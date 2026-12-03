import { useEffect, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft,
  BookOpen,
  CloudOff,
  HardDrive,
  Headphones,
  Loader2,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { useStore } from '../store'
import { useOfflineStore } from '../offline/store'
import { type OfflineBookRecord, formatBytes, getStorageEstimate } from '../offline/db'
import { useBookCoverUrl } from '../offline/covers'
import { useToast } from '../contexts/toast'
import type { Book } from '../types'
import EbookReader from '../components/EbookReader'
import AudiobookPlayer from '../components/AudiobookPlayer'

type OfflineSort = 'recent' | 'size' | 'title' | 'author'

function DownloadedBookRow({
  record,
  onOpen,
  onRemove,
  removing,
}: {
  record: OfflineBookRecord
  onOpen: (book: Book) => void
  onRemove: (record: OfflineBookRecord) => void
  removing: boolean
}) {
  const { book } = record
  const [imgError, setImgError] = useState(false)
  const coverUrl = useBookCoverUrl(book, imgError)
  const storedSize = record.fileSize + record.coverSize
  const formatBadge = (book.audio_format || book.file_format || '').toUpperCase().replace(/^\./, '')
  const progressPct = book.progress ? Math.round(book.progress * 100) : 0

  return (
    <div className="group flex items-center gap-3 p-3 rounded-xl bg-surface-card border border-line hover:border-line-strong transition-colors">
      {/* Clickable book area */}
      <div
        role="button"
        tabIndex={0}
        onClick={() => onOpen(book)}
        onKeyDown={e => e.key === 'Enter' && onOpen(book)}
        className="flex items-center gap-3 flex-1 min-w-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"
      >
        {/* Thumbnail */}
        <div className="relative shrink-0 w-12 h-[72px] rounded-md overflow-hidden bg-surface-raised border border-line flex items-center justify-center">
          {coverUrl ? (
            <img
              src={coverUrl}
              alt={book.title ?? book.filename}
              onError={() => setImgError(true)}
              className="w-full h-full object-cover"
              draggable={false}
            />
          ) : book.is_audiobook ? (
            <Headphones size={20} className="text-ink-faint" />
          ) : (
            <BookOpen size={20} className="text-ink-faint" />
          )}
          {progressPct > 0 && (
            <div className="absolute bottom-0 left-0 right-0 h-1 bg-black/50">
              <div className="h-full bg-accent" style={{ width: `${Math.min(100, progressPct)}%` }} />
            </div>
          )}
        </div>

        {/* Details */}
        <div className="flex-1 min-w-0 flex flex-col gap-1">
          <p className="text-sm font-medium text-ink truncate">
            {book.title || book.filename}
          </p>
          {book.author && (
            <p className="text-xs text-ink-muted truncate">{book.author}</p>
          )}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-ink-faint">
            {formatBadge && (
              <span className="px-1.5 py-0.5 rounded bg-surface-high text-ink-muted font-semibold uppercase tracking-wide border border-line">
                {formatBadge}
              </span>
            )}
            <span className="font-medium text-ink-muted">{formatBytes(storedSize)}</span>
            {progressPct > 0 && <span>• {progressPct}%</span>}
            {record.pendingProgressSync && (
              <span className="text-accent">• Progress pending sync</span>
            )}
          </div>
        </div>
      </div>

      {/* Actions */}
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => onOpen(book)}
          className="px-3 py-1.5 rounded-lg text-xs font-medium bg-accent/15 text-accent border border-accent/30 hover:bg-accent/25 transition-colors flex items-center gap-1.5"
        >
          {book.is_audiobook ? <Headphones size={13} /> : <BookOpen size={13} />}
          <span className="hidden xs:inline sm:inline">{book.is_audiobook ? 'Listen' : 'Read'}</span>
        </button>

        <button
          type="button"
          onClick={() => onRemove(record)}
          disabled={removing}
          title="Remove from this device to free space"
          aria-label={`Remove ${book.title || book.filename} from this device`}
          className="p-2 rounded-lg text-ink-muted hover:text-danger hover:bg-danger/10 border border-transparent hover:border-danger/30 transition-colors disabled:opacity-50"
        >
          {removing ? <Loader2 size={15} className="animate-spin" /> : <Trash2 size={15} />}
        </button>
      </div>
    </div>
  )
}

export default function DownloadsPage() {
  const { setView } = useStore()
  const { addToast } = useToast()
  const queryClient = useQueryClient()

  const isOffline = useOfflineStore(s => s.isOffline)
  const downloadedBooksMap = useOfflineStore(s => s.downloadedBooks)
  const activeDownloadsMap = useOfflineStore(s => s.activeDownloads)
  const syncingProgress = useOfflineStore(s => s.syncingProgress)
  const removeBook = useOfflineStore(s => s.removeBook)
  const removeAllBooks = useOfflineStore(s => s.removeAllBooks)
  const cancelDownload = useOfflineStore(s => s.cancelDownload)
  const syncPendingProgress = useOfflineStore(s => s.syncPendingProgress)

  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<OfflineSort>('recent')
  const [removingId, setRemovingId] = useState<number | null>(null)
  const [confirmClearAll, setConfirmClearAll] = useState(false)
  const [clearingAll, setClearingAll] = useState(false)
  const [storageEstimate, setStorageEstimate] = useState<{ usage: number; quota: number } | null>(null)
  const [activeReaderBook, setActiveReaderBook] = useState<Book | null>(null)
  const [activePlayerBook, setActivePlayerBook] = useState<Book | null>(null)

  const downloadedList = useMemo(() => Object.values(downloadedBooksMap), [downloadedBooksMap])
  const activeDownloads = useMemo(() => Object.values(activeDownloadsMap), [activeDownloadsMap])

  const totalBookBytes = useMemo(
    () => downloadedList.reduce((sum, rec) => sum + rec.fileSize + rec.coverSize, 0),
    [downloadedList]
  )

  const pendingSyncCount = useMemo(
    () => downloadedList.filter(r => r.pendingProgressSync).length,
    [downloadedList]
  )

  // Refresh browser storage estimate whenever downloads change
  useEffect(() => {
    let active = true
    getStorageEstimate().then(est => {
      if (active) setStorageEstimate(est)
    })
    return () => { active = false }
  }, [downloadedList.length, totalBookBytes])

  const filteredBooks = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = q
      ? downloadedList.filter(rec => {
          const b = rec.book
          return (
            (b.title || '').toLowerCase().includes(q) ||
            (b.author || '').toLowerCase().includes(q) ||
            (b.series || '').toLowerCase().includes(q) ||
            b.filename.toLowerCase().includes(q)
          )
        })
      : [...downloadedList]

    list.sort((a, b) => {
      switch (sort) {
        case 'size':
          return (b.fileSize + b.coverSize) - (a.fileSize + a.coverSize)
        case 'title':
          return (a.book.title || a.book.filename).localeCompare(b.book.title || b.book.filename)
        case 'author':
          return (a.book.author || '').localeCompare(b.book.author || '')
        case 'recent':
        default:
          return new Date(b.downloadedAt).getTime() - new Date(a.downloadedAt).getTime()
      }
    })
    return list
  }, [downloadedList, query, sort])

  const handleOpenBook = (book: Book) => {
    // Use latest book snapshot from offline store so local progress is up to date
    const latest = useOfflineStore.getState().downloadedBooks[book.id]?.book ?? book
    if (latest.is_audiobook) {
      setActivePlayerBook(latest)
    } else {
      setActiveReaderBook(latest)
    }
  }

  const handleRemoveOne = async (record: OfflineBookRecord) => {
    setRemovingId(record.id)
    try {
      const freed = await removeBook(record.id)
      addToast(
        'success',
        `Removed "${record.book.title || record.book.filename}" from device (${formatBytes(freed)} freed)`
      )
    } catch (err) {
      addToast('error', err instanceof Error ? err.message : 'Failed to remove offline copy')
    } finally {
      setRemovingId(null)
    }
  }

  const handleClearAll = async () => {
    if (!confirmClearAll) {
      setConfirmClearAll(true)
      return
    }
    setClearingAll(true)
    try {
      const freed = await removeAllBooks()
      setConfirmClearAll(false)
      addToast('success', `Cleared all offline books (${formatBytes(freed)} freed)`)
    } catch (err) {
      addToast('error', err instanceof Error ? err.message : 'Failed to clear offline books')
    } finally {
      setClearingAll(false)
    }
  }

  const handleManualSync = async () => {
    const synced = await syncPendingProgress()
    if (synced > 0) {
      queryClient.invalidateQueries({ queryKey: ['books'] })
      addToast('success', `Synced reading progress for ${synced} ${synced === 1 ? 'book' : 'books'}.`)
    } else {
      addToast('info', 'All reading progress is already up to date.')
    }
  }

  const quotaPct =
    storageEstimate && storageEstimate.quota > 0
      ? Math.min(100, (storageEstimate.usage / storageEstimate.quota) * 100)
      : null

  return (
    <div className="max-w-3xl mx-auto px-4 py-6 flex flex-col gap-5">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          {!isOffline && (
            <button
              type="button"
              onClick={() => setView('library')}
              className="p-2 rounded-lg border border-line bg-surface-raised text-ink-muted hover:text-ink hover:border-line-strong transition-colors"
              aria-label="Back to library"
              title="Back to library"
            >
              <ArrowLeft size={16} />
            </button>
          )}
          <div className="min-w-0">
            <h1 className="text-lg font-semibold text-ink truncate">Offline Library</h1>
            <p className="text-xs text-ink-muted">
              Books saved on this device for offline reading &amp; listening
            </p>
          </div>
        </div>

        {downloadedList.length > 0 && (
          <button
            type="button"
            onClick={handleClearAll}
            onBlur={() => setConfirmClearAll(false)}
            disabled={clearingAll}
            className={[
              'shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors',
              confirmClearAll
                ? 'bg-danger text-white hover:bg-danger/85'
                : 'text-danger border border-danger/40 hover:bg-danger/10',
            ].join(' ')}
          >
            {clearingAll ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
            {confirmClearAll ? 'Confirm Remove All' : 'Remove All'}
          </button>
        )}
      </div>

      {/* Storage summary card */}
      <div className="card p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-accent/15 text-accent flex items-center justify-center shrink-0">
              <HardDrive size={18} />
            </div>
            <div>
              <p className="text-sm font-medium text-ink">
                {formatBytes(totalBookBytes)} used on this device
              </p>
              <p className="text-xs text-ink-muted">
                {downloadedList.length} {downloadedList.length === 1 ? 'book' : 'books'} saved offline
                {storageEstimate && storageEstimate.quota > 0 && (
                  <> • {formatBytes(Math.max(0, storageEstimate.quota - storageEstimate.usage))} available</>
                )}
              </p>
            </div>
          </div>

          {pendingSyncCount > 0 && !isOffline && (
            <button
              type="button"
              onClick={handleManualSync}
              disabled={syncingProgress}
              className="btn-outline !px-3 !py-1.5 !text-xs"
            >
              <RefreshCw size={13} className={syncingProgress ? 'animate-spin' : ''} />
              {syncingProgress
                ? 'Syncing…'
                : `Sync progress (${pendingSyncCount})`}
            </button>
          )}
        </div>

        {quotaPct !== null && (
          <div className="w-full h-1.5 rounded-full bg-surface-high overflow-hidden">
            <div
              className="h-full bg-accent rounded-full transition-all duration-300"
              style={{ width: `${Math.max(downloadedList.length > 0 ? 1 : 0, quotaPct)}%` }}
            />
          </div>
        )}

        <p className="text-[11px] text-ink-faint">
          Removing a downloaded book only deletes the offline copy from this device to free up storage — your library on the server is never affected.
        </p>
      </div>

      {/* Active downloads */}
      {activeDownloads.length > 0 && (
        <div className="card p-4 flex flex-col gap-3">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
            Downloading ({activeDownloads.length})
          </h2>
          <div className="flex flex-col gap-2.5">
            {activeDownloads.map(dl => (
              <div key={dl.bookId} className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-ink truncate">{dl.title}</span>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-ink-muted font-mono">
                      {dl.total > 0
                        ? `${formatBytes(dl.received)} / ${formatBytes(dl.total)} (${dl.progress}%)`
                        : `${formatBytes(dl.received)}`}
                    </span>
                    <button
                      type="button"
                      onClick={() => cancelDownload(dl.bookId)}
                      className="p-1 rounded text-ink-muted hover:text-danger hover:bg-danger/10 transition-colors"
                      title="Cancel download"
                      aria-label={`Cancel downloading ${dl.title}`}
                    >
                      <X size={14} />
                    </button>
                  </div>
                </div>
                <div className="w-full h-1.5 rounded-full bg-surface-high overflow-hidden">
                  <div
                    className="h-full bg-accent transition-all duration-150"
                    style={{ width: `${Math.max(4, dl.progress)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Search + Sort (when there are downloaded books) */}
      {downloadedList.length > 0 && (
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Filter offline books…"
              className="field !pl-9 !pr-8"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink"
                aria-label="Clear search"
              >
                <X size={14} />
              </button>
            )}
          </div>

          <select
            value={sort}
            onChange={e => setSort(e.target.value as OfflineSort)}
            aria-label="Sort offline books"
            className="field sm:w-48"
          >
            <option value="recent">Recently Downloaded</option>
            <option value="size">Largest First</option>
            <option value="title">Title (A–Z)</option>
            <option value="author">Author (A–Z)</option>
          </select>
        </div>
      )}

      {/* Book list or empty state */}
      {downloadedList.length === 0 && activeDownloads.length === 0 ? (
        <div className="card p-10 flex flex-col items-center justify-center text-center gap-3 text-ink-muted">
          <CloudOff className="w-12 h-12 opacity-30" />
          <p className="text-base font-medium text-ink">No offline books yet</p>
          <p className="text-sm max-w-md leading-relaxed">
            {isOffline
              ? 'Reconnect to your Bookie+ server to download EPUBs, PDFs, or audiobooks for offline reading.'
              : 'Open any EPUB, PDF, or audiobook menu (⋮) or Book Details and choose "Save offline" to keep a copy on this device.'}
          </p>
          {!isOffline && (
            <button
              type="button"
              onClick={() => setView('library')}
              className="btn-primary mt-2"
            >
              Browse Library
            </button>
          )}
        </div>
      ) : filteredBooks.length === 0 ? (
        <div className="card p-8 text-center text-sm text-ink-muted">
          No downloaded books match &ldquo;{query}&rdquo;.
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {filteredBooks.map(rec => (
            <DownloadedBookRow
              key={rec.id}
              record={rec}
              onOpen={handleOpenBook}
              onRemove={handleRemoveOne}
              removing={removingId === rec.id}
            />
          ))}
        </div>
      )}

      {/* Fullscreen Ebook Reader */}
      {activeReaderBook && (
        <div className="fixed inset-0 z-50 bg-surface-card flex flex-col">
          <div className="flex-1 min-h-0">
            <EbookReader
              book={activeReaderBook}
              onClose={() => {
                setActiveReaderBook(null)
                if (!isOffline) queryClient.invalidateQueries({ queryKey: ['books'] })
              }}
            />
          </div>
        </div>
      )}

      {/* Fullscreen Audiobook Player */}
      {activePlayerBook && (
        <div className="fixed inset-0 z-50 bg-surface flex flex-col">
          <div className="absolute top-4 right-4 z-10">
            <button
              onClick={() => {
                setActivePlayerBook(null)
                if (!isOffline) queryClient.invalidateQueries({ queryKey: ['books'] })
              }}
              className="p-2 rounded bg-surface-raised hover:bg-surface-high border border-line text-ink transition-colors"
              aria-label="Close player"
            >
              <X size={20} />
            </button>
          </div>
          <div className="flex-1 min-h-0">
            <AudiobookPlayer
              book={activePlayerBook}
              onClose={() => {
                setActivePlayerBook(null)
                if (!isOffline) queryClient.invalidateQueries({ queryKey: ['books'] })
              }}
            />
          </div>
        </div>
      )}
    </div>
  )
}
