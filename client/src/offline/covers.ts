import { useEffect, useState } from 'react'
import type { Book } from '../types'
import { getOfflineCover } from './db'
import { useOfflineStore } from './store'

const coverUrlCache = new Map<number, string>()
const pendingLoads = new Map<number, Promise<string | null>>()

export function getOfflineCoverUrl(bookId: number): Promise<string | null> {
  const cached = coverUrlCache.get(bookId)
  if (cached) return Promise.resolve(cached)

  const existing = pendingLoads.get(bookId)
  if (existing) return existing

  const promise = getOfflineCover(bookId)
    .then(blob => {
      pendingLoads.delete(bookId)
      if (!blob) return null
      const existingAgain = coverUrlCache.get(bookId)
      if (existingAgain) return existingAgain
      const url = URL.createObjectURL(blob)
      coverUrlCache.set(bookId, url)
      return url
    })
    .catch(() => {
      pendingLoads.delete(bookId)
      return null
    })

  pendingLoads.set(bookId, promise)
  return promise
}

export function revokeOfflineCoverUrl(bookId: number): void {
  const url = coverUrlCache.get(bookId)
  if (url) {
    URL.revokeObjectURL(url)
    coverUrlCache.delete(bookId)
  }
}

export function revokeAllOfflineCoverUrls(): void {
  for (const url of coverUrlCache.values()) {
    URL.revokeObjectURL(url)
  }
  coverUrlCache.clear()
}

/**
 * Returns the best cover image URL for a book:
 * - Uses the locally stored IndexedDB cover blob when offline or when a downloaded cover is cached
 * - Falls back to the server cover endpoint when online
 */
export function useBookCoverUrl(book: Book | null | undefined, imgError: boolean): string | null {
  const isOffline = useOfflineStore(s => s.isOffline)
  const hasOfflineCover = useOfflineStore(s => (book ? (s.downloadedBooks[book.id]?.coverSize ?? 0) > 0 : false))
  const [localUrl, setLocalUrl] = useState<string | null>(() =>
    book && hasOfflineCover ? (coverUrlCache.get(book.id) ?? null) : null
  )

  useEffect(() => {
    if (!book || !hasOfflineCover) {
      setLocalUrl(null)
      return
    }
    const cached = coverUrlCache.get(book.id)
    if (cached) {
      setLocalUrl(cached)
      return
    }
    let active = true
    getOfflineCoverUrl(book.id).then(url => {
      if (active) setLocalUrl(url)
    })
    return () => { active = false }
  }, [book?.id, hasOfflineCover])

  if (!book || imgError) return null
  if (localUrl) return localUrl
  if (isOffline) return null
  if (!book.cover_filename) return null
  return `/api/books/${book.id}/cover?t=${book.date_modified ?? ''}`
}
