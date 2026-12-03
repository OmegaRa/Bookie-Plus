import type { Book } from '../types'

const DB_NAME = 'bookie-offline'
const DB_VERSION = 1
const STORE_BOOKS = 'books'
const STORE_FILES = 'files'
const STORE_COVERS = 'covers'

export interface OfflineChapter {
  title: string
  start_time?: number
}

export interface OfflineAudiobookMeta {
  title?: string
  author?: string
  narrator?: string
  duration?: number
  format?: string
  chapters?: OfflineChapter[]
}

export interface OfflineBookRecord {
  id: number
  book: Book
  audiobookMeta?: OfflineAudiobookMeta | null
  fileSize: number
  coverSize: number
  mimeType: string
  downloadedAt: string
  pendingProgressSync?: boolean
  progressUpdatedAt?: string
}

interface StoredFile {
  id: number
  blob: Blob
  mimeType: string
}

interface StoredCover {
  id: number
  blob: Blob
}

let dbPromise: Promise<IDBDatabase> | null = null

export function isIndexedDBSupported(): boolean {
  return typeof indexedDB !== 'undefined'
}

export function isOfflineSupported(book: Pick<Book, 'is_audiobook' | 'file_format'>): boolean {
  if (book.is_audiobook) return true
  const fmt = (book.file_format || '').toLowerCase().replace(/^\./, '')
  return fmt === 'epub' || fmt === 'pdf'
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || isNaN(bytes) || bytes < 0) return '0 B'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function openDB(): Promise<IDBDatabase> {
  if (!isIndexedDBSupported()) {
    return Promise.reject(new Error('Offline storage (IndexedDB) is not available in this browser.'))
  }
  if (dbPromise) return dbPromise

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)

    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE_BOOKS)) {
        db.createObjectStore(STORE_BOOKS, { keyPath: 'id' })
      }
      if (!db.objectStoreNames.contains(STORE_FILES)) {
        db.createObjectStore(STORE_FILES, { keyPath: 'id' })
      }
      if (!db.objectStoreNames.contains(STORE_COVERS)) {
        db.createObjectStore(STORE_COVERS, { keyPath: 'id' })
      }
    }

    req.onsuccess = () => {
      const db = req.result
      db.onversionchange = () => {
        db.close()
        dbPromise = null
      }
      resolve(db)
    }

    req.onerror = () => {
      dbPromise = null
      reject(req.error ?? new Error('Failed to open offline database'))
    }
  })

  return dbPromise
}

function wrapRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'))
  })
}

function wrapTransaction(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => {
      const err = tx.error
      if (err && (err.name === 'QuotaExceededError' || err.message?.toLowerCase().includes('quota'))) {
        reject(new Error('Not enough storage space on this device. Remove some offline books to free up space.'))
        return
      }
      reject(err ?? new Error('Offline storage transaction failed'))
    }
    tx.onabort = () => {
      const err = tx.error
      if (err && (err.name === 'QuotaExceededError' || err.message?.toLowerCase().includes('quota'))) {
        reject(new Error('Not enough storage space on this device. Remove some offline books to free up space.'))
        return
      }
      reject(err ?? new Error('Offline storage transaction aborted'))
    }
  })
}

export async function getAllOfflineBooks(): Promise<OfflineBookRecord[]> {
  if (!isIndexedDBSupported()) return []
  const db = await openDB()
  const tx = db.transaction(STORE_BOOKS, 'readonly')
  const records = await wrapRequest(tx.objectStore(STORE_BOOKS).getAll())
  return (records as OfflineBookRecord[]) ?? []
}

export async function getOfflineBook(id: number): Promise<OfflineBookRecord | null> {
  if (!isIndexedDBSupported()) return null
  const db = await openDB()
  const tx = db.transaction(STORE_BOOKS, 'readonly')
  const record = await wrapRequest(tx.objectStore(STORE_BOOKS).get(id))
  return (record as OfflineBookRecord | undefined) ?? null
}

export async function getOfflineFile(id: number): Promise<Blob | null> {
  if (!isIndexedDBSupported()) return null
  const db = await openDB()
  const tx = db.transaction(STORE_FILES, 'readonly')
  const record = (await wrapRequest(tx.objectStore(STORE_FILES).get(id))) as StoredFile | undefined
  return record?.blob ?? null
}

export async function getOfflineCover(id: number): Promise<Blob | null> {
  if (!isIndexedDBSupported()) return null
  const db = await openDB()
  const tx = db.transaction(STORE_COVERS, 'readonly')
  const record = (await wrapRequest(tx.objectStore(STORE_COVERS).get(id))) as StoredCover | undefined
  return record?.blob ?? null
}

export async function saveOfflineBook(
  record: OfflineBookRecord,
  fileBlob: Blob,
  coverBlob?: Blob | null,
): Promise<void> {
  const db = await openDB()
  const tx = db.transaction([STORE_BOOKS, STORE_FILES, STORE_COVERS], 'readwrite')

  tx.objectStore(STORE_BOOKS).put(record)
  tx.objectStore(STORE_FILES).put({
    id: record.id,
    blob: fileBlob,
    mimeType: record.mimeType,
  } satisfies StoredFile)

  if (coverBlob) {
    tx.objectStore(STORE_COVERS).put({
      id: record.id,
      blob: coverBlob,
    } satisfies StoredCover)
  } else {
    tx.objectStore(STORE_COVERS).delete(record.id)
  }

  await wrapTransaction(tx)
}

export async function updateOfflineBookRecord(record: OfflineBookRecord): Promise<void> {
  if (!isIndexedDBSupported()) return
  const db = await openDB()
  const tx = db.transaction(STORE_BOOKS, 'readwrite')
  tx.objectStore(STORE_BOOKS).put(record)
  await wrapTransaction(tx)
}

export async function deleteOfflineBook(id: number): Promise<void> {
  if (!isIndexedDBSupported()) return
  const db = await openDB()
  const tx = db.transaction([STORE_BOOKS, STORE_FILES, STORE_COVERS], 'readwrite')
  tx.objectStore(STORE_BOOKS).delete(id)
  tx.objectStore(STORE_FILES).delete(id)
  tx.objectStore(STORE_COVERS).delete(id)
  await wrapTransaction(tx)
}

export async function clearAllOfflineBooks(): Promise<void> {
  if (!isIndexedDBSupported()) return
  const db = await openDB()
  const tx = db.transaction([STORE_BOOKS, STORE_FILES, STORE_COVERS], 'readwrite')
  tx.objectStore(STORE_BOOKS).clear()
  tx.objectStore(STORE_FILES).clear()
  tx.objectStore(STORE_COVERS).clear()
  await wrapTransaction(tx)
}

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (navigator.storage?.persist) {
      return await navigator.storage.persist()
    }
  } catch {
    // Ignore unsupported browsers
  }
  return false
}

export async function getStorageEstimate(): Promise<{ usage: number; quota: number } | null> {
  try {
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate()
      if (typeof est.usage === 'number' && typeof est.quota === 'number') {
        return { usage: est.usage, quota: est.quota }
      }
    }
  } catch {
    // Ignore unsupported browsers
  }
  return null
}
