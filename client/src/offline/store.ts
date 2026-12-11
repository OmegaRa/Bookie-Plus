import { create } from 'zustand'
import type { Book } from '../types'
import * as api from '../api/client'
import {
  type OfflineAudiobookMeta,
  type OfflineBookRecord,
  clearAllOfflineBooks,
  deleteOfflineBook,
  getAllOfflineBooks,
  isOfflineSupported,
  requestPersistentStorage,
  saveOfflineBook,
  updateOfflineBookRecord,
} from './db'
import { revokeAllOfflineCoverUrls, revokeOfflineCoverUrl } from './covers'

export interface ActiveDownload {
  bookId: number
  title: string
  progress: number // 0 - 100
  received: number
  total: number
}

interface ProgressPatch {
  progress: number
  progress_location?: string | null
  read_status?: string
  chapter_title?: string
  chapter_progress?: number
}

interface OfflineStoreState {
  navigatorOnline: boolean
  serverReachable: boolean
  isOffline: boolean
  hydrated: boolean
  downloadedBooks: Record<number, OfflineBookRecord>
  activeDownloads: Record<number, ActiveDownload>
  syncingProgress: boolean

  hydrate: () => Promise<void>
  setNavigatorOnline: (online: boolean) => void
  setServerReachable: (reachable: boolean) => void
  downloadBook: (book: Book) => Promise<OfflineBookRecord>
  cancelDownload: (bookId: number) => void
  removeBook: (bookId: number) => Promise<number>
  removeAllBooks: () => Promise<number>
  saveProgress: (bookId: number, patch: ProgressPatch) => Promise<void>
  syncPendingProgress: () => Promise<number>
}

const activeAbortControllers = new Map<number, AbortController>()

function inferMimeType(book: Book, headerType: string | null): string {
  if (headerType && headerType !== 'application/octet-stream') {
    return headerType.split(';')[0].trim()
  }
  const fmt = (book.audio_format || book.file_format || '').toLowerCase().replace(/^\./, '')
  switch (fmt) {
    case 'epub': return 'application/epub+zip'
    case 'pdf': return 'application/pdf'
    case 'mp3': return 'audio/mpeg'
    case 'm4b':
    case 'm4a': return 'audio/mp4'
    case 'ogg': return 'audio/ogg'
    case 'opus': return 'audio/opus'
    case 'flac': return 'audio/flac'
    case 'aac': return 'audio/aac'
    case 'wma': return 'audio/x-ms-wma'
    default: return 'application/octet-stream'
  }
}

export const useOfflineStore = create<OfflineStoreState>((set, get) => ({
  navigatorOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
  serverReachable: true,
  isOffline: typeof navigator !== 'undefined' ? !navigator.onLine : false,
  hydrated: false,
  downloadedBooks: {},
  activeDownloads: {},
  syncingProgress: false,

  hydrate: async () => {
    try {
      const records = await getAllOfflineBooks()
      const map: Record<number, OfflineBookRecord> = {}
      for (const rec of records) {
        map[rec.id] = rec
      }
      set({ downloadedBooks: map, hydrated: true })
    } catch (err) {
      console.error('Failed to hydrate offline library:', err)
      set({ hydrated: true })
    }
  },

  setNavigatorOnline: (online: boolean) => {
    set(state => {
      const serverReachable = online ? state.serverReachable : false
      return {
        navigatorOnline: online,
        serverReachable,
        isOffline: !online || !serverReachable,
      }
    })
  },

  setServerReachable: (reachable: boolean) => {
    set(state => ({
      serverReachable: reachable,
      isOffline: !state.navigatorOnline || !reachable,
    }))
  },

  downloadBook: async (book: Book) => {
    if (!isOfflineSupported(book)) {
      throw new Error(`Offline reading isn't supported for ${book.file_format?.toUpperCase() || 'this'} format.`)
    }

    const existingActive = get().activeDownloads[book.id]
    if (existingActive) {
      throw new Error('This book is already downloading.')
    }

    const controller = new AbortController()
    activeAbortControllers.set(book.id, controller)

    const initialTotal = book.file_size || 0
    set(state => ({
      activeDownloads: {
        ...state.activeDownloads,
        [book.id]: {
          bookId: book.id,
          title: book.title || book.filename,
          progress: 0,
          received: 0,
          total: initialTotal,
        },
      },
    }))

    try {
      // Ask browser not to evict our offline library
      void requestPersistentStorage()

      // Fetch book file with progress tracking
      const fileResponse = await fetch(api.getDownloadUrl(book.id), {
        credentials: 'include',
        signal: controller.signal,
      })

      if (!fileResponse.ok) {
        throw new Error(`Download failed (HTTP ${fileResponse.status})`)
      }

      const contentLengthHeader = fileResponse.headers.get('Content-Length')
      const total = contentLengthHeader ? parseInt(contentLengthHeader, 10) : initialTotal
      const mimeType = inferMimeType(book, fileResponse.headers.get('Content-Type'))

      let fileBlob: Blob
      if (fileResponse.body && typeof fileResponse.body.getReader === 'function') {
        const reader = fileResponse.body.getReader()
        const chunks: BlobPart[] = []
        let received = 0
        let lastUpdate = 0

        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          if (value) {
            chunks.push(value)
            received += value.byteLength
            const now = Date.now()
            if (now - lastUpdate >= 80 || (total > 0 && received >= total)) {
              lastUpdate = now
              const progress = total > 0 ? Math.min(99, Math.round((received / total) * 100)) : 50
              set(state => {
                if (!state.activeDownloads[book.id]) return state
                return {
                  activeDownloads: {
                    ...state.activeDownloads,
                    [book.id]: {
                      ...state.activeDownloads[book.id],
                      progress,
                      received,
                      total: total || received,
                    },
                  },
                }
              })
            }
          }
        }
        fileBlob = new Blob(chunks, { type: mimeType })
      } else {
        const raw = await fileResponse.blob()
        fileBlob = raw.type ? raw : new Blob([raw], { type: mimeType })
      }

      // Fetch cover image and audiobook metadata (non-fatal if either fails)
      let coverBlob: Blob | null = null
      if (book.cover_filename) {
        try {
          const coverRes = await fetch(`/api/books/${book.id}/cover?t=${book.date_modified ?? ''}`, {
            credentials: 'include',
            signal: controller.signal,
          })
          if (coverRes.ok) {
            coverBlob = await coverRes.blob()
          }
        } catch (err) {
          if (controller.signal.aborted) throw err
        }
      }

      let audiobookMeta: OfflineAudiobookMeta | null = null
      if (book.is_audiobook) {
        try {
          const metaRes = await fetch(`/api/audiobooks/${book.id}/metadata`, {
            credentials: 'include',
            signal: controller.signal,
          })
          if (metaRes.ok) {
            audiobookMeta = (await metaRes.json()) as OfflineAudiobookMeta
          }
        } catch (err) {
          if (controller.signal.aborted) throw err
        }
        if (!audiobookMeta) {
          let parsedChapters: OfflineAudiobookMeta['chapters'] = []
          if (book.chapters) {
            try {
              parsedChapters = JSON.parse(book.chapters)
            } catch {
              parsedChapters = []
            }
          }
          audiobookMeta = {
            title: book.title || book.filename,
            author: book.author || undefined,
            narrator: book.narrator || undefined,
            duration: book.duration || undefined,
            format: book.audio_format || book.file_format || undefined,
            chapters: parsedChapters,
          }
        }
      }

      // Preserve any unsynced local progress if re-downloading
      const prevRecord = get().downloadedBooks[book.id]
      const mergedBook: Book = prevRecord?.pendingProgressSync
        ? {
            ...book,
            progress: prevRecord.book.progress,
            progress_location: prevRecord.book.progress_location,
            read_status: prevRecord.book.read_status,
          }
        : book

      const record: OfflineBookRecord = {
        id: book.id,
        book: mergedBook,
        audiobookMeta,
        fileSize: fileBlob.size,
        coverSize: coverBlob?.size ?? 0,
        mimeType,
        downloadedAt: new Date().toISOString(),
        pendingProgressSync: prevRecord?.pendingProgressSync ?? false,
        progressUpdatedAt: prevRecord?.progressUpdatedAt,
      }

      await saveOfflineBook(record, fileBlob, coverBlob)
      revokeOfflineCoverUrl(book.id)

      set(state => {
        const nextActive = { ...state.activeDownloads }
        delete nextActive[book.id]
        return {
          activeDownloads: nextActive,
          downloadedBooks: {
            ...state.downloadedBooks,
            [book.id]: record,
          },
        }
      })

      return record
    } catch (err) {
      set(state => {
        const nextActive = { ...state.activeDownloads }
        delete nextActive[book.id]
        return { activeDownloads: nextActive }
      })
      if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        throw new Error('Download cancelled')
      }
      throw err
    } finally {
      activeAbortControllers.delete(book.id)
    }
  },

  cancelDownload: (bookId: number) => {
    const controller = activeAbortControllers.get(bookId)
    if (controller) {
      controller.abort()
      activeAbortControllers.delete(bookId)
    }
    set(state => {
      const nextActive = { ...state.activeDownloads }
      delete nextActive[bookId]
      return { activeDownloads: nextActive }
    })
  },

  removeBook: async (bookId: number) => {
    const existing = get().downloadedBooks[bookId]
    const freedBytes = existing ? existing.fileSize + existing.coverSize : 0
    await deleteOfflineBook(bookId)
    revokeOfflineCoverUrl(bookId)
    set(state => {
      const next = { ...state.downloadedBooks }
      delete next[bookId]
      return { downloadedBooks: next }
    })
    return freedBytes
  },

  removeAllBooks: async () => {
    const all = Object.values(get().downloadedBooks)
    const freedBytes = all.reduce((sum, rec) => sum + rec.fileSize + rec.coverSize, 0)
    await clearAllOfflineBooks()
    revokeAllOfflineCoverUrls()
    set({ downloadedBooks: {} })
    return freedBytes
  },

  saveProgress: async (bookId: number, patch: ProgressPatch) => {
    const nowIso = new Date().toISOString()
    const existing = get().downloadedBooks[bookId]

    // Always update the local downloaded record immediately if present
    const updateLocal = async (pendingSync: boolean) => {
      if (!existing) return
      const current = get().downloadedBooks[bookId] ?? existing
      const updatedRecord: OfflineBookRecord = {
        ...current,
        book: {
          ...current.book,
          progress: patch.progress,
          progress_location: patch.progress_location === undefined ? current.book.progress_location : patch.progress_location,
          read_status: patch.read_status ?? current.book.read_status,
        },
        pendingProgressSync: pendingSync,
        progressUpdatedAt: nowIso,
      }
      set(state => ({
        downloadedBooks: {
          ...state.downloadedBooks,
          [bookId]: updatedRecord,
        },
      }))
      await updateOfflineBookRecord(updatedRecord).catch(() => {})

      // If this book has a linked companion that is also downloaded locally,
      // mirror progress locally right away so offline switching picks up cleanly.
      const compId = updatedRecord.book.companion_id
      if (compId) {
        const compRec = get().downloadedBooks[compId]
        if (compRec) {
          let compLocation: string | null = null
          if (patch.progress <= 0 && patch.read_status === 'unread') {
            compLocation = null
          } else if (compRec.book.is_audiobook && compRec.book.duration && compRec.book.duration > 0) {
            compLocation = String((patch.progress * compRec.book.duration).toFixed(2))
          } else if ((compRec.book.file_format || '').toLowerCase() === 'pdf' && compRec.book.page_count) {
            compLocation = String(Math.max(1, Math.min(compRec.book.page_count, Math.round(patch.progress * compRec.book.page_count))))
          }
          const updatedComp: OfflineBookRecord = {
            ...compRec,
            book: {
              ...compRec.book,
              progress: patch.progress,
              progress_location: compLocation,
              read_status: patch.read_status ?? (patch.progress >= 0.99 ? 'finished' : 'reading'),
            },
            pendingProgressSync: pendingSync,
            progressUpdatedAt: nowIso,
          }
          set(state => ({
            downloadedBooks: {
              ...state.downloadedBooks,
              [compId]: updatedComp,
            },
          }))
          await updateOfflineBookRecord(updatedComp).catch(() => {})
        }
      }
    }

    if (get().isOffline) {
      await updateLocal(true)
      return
    }

    try {
      const resp = await api.saveBookProgress(bookId, patch)
      await updateLocal(false)
      // If server returned a chapter-accurate companion sync result, apply it to local companion cache too
      if (resp?.companion_synced) {
        const synced = resp.companion_synced
        const compRec = get().downloadedBooks[synced.id]
        if (compRec) {
          const updatedComp: OfflineBookRecord = {
            ...compRec,
            book: {
              ...compRec.book,
              progress: synced.progress,
              progress_location: synced.progress_location,
              read_status: synced.read_status,
            },
            pendingProgressSync: false,
            progressUpdatedAt: nowIso,
          }
          set(state => ({
            downloadedBooks: {
              ...state.downloadedBooks,
              [synced.id]: updatedComp,
            },
          }))
          await updateOfflineBookRecord(updatedComp).catch(() => {})
        }
      }
    } catch {
      // Network error or server unreachable — keep local progress queued for sync
      await updateLocal(true)
    }
  },

  syncPendingProgress: async () => {
    if (get().isOffline || get().syncingProgress) return 0
    const pending = Object.values(get().downloadedBooks).filter(r => r.pendingProgressSync)
    if (pending.length === 0) return 0

    set({ syncingProgress: true })
    let syncedCount = 0

    try {
      for (const rec of pending) {
        if (get().isOffline) break
        try {
          await api.saveBookProgress(rec.id, {
            progress: rec.book.progress ?? 0,
            progress_location: rec.book.progress_location ?? null,
            read_status: rec.book.read_status ?? 'reading',
          })
          const updated: OfflineBookRecord = { ...rec, pendingProgressSync: false }
          await updateOfflineBookRecord(updated)
          set(state => ({
            downloadedBooks: {
              ...state.downloadedBooks,
              [rec.id]: updated,
            },
          }))
          syncedCount++
        } catch (err) {
          // If book no longer exists on server (404), stop retrying it
          if (err instanceof Error && err.message.includes('HTTP 404')) {
            const updated: OfflineBookRecord = { ...rec, pendingProgressSync: false }
            await updateOfflineBookRecord(updated).catch(() => {})
            set(state => ({
              downloadedBooks: {
                ...state.downloadedBooks,
                [rec.id]: updated,
              },
            }))
          }
        }
      }
    } finally {
      set({ syncingProgress: false })
    }

    return syncedCount
  },
}))
