import { useEffect, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft,
  BookOpen,
  CloudOff,
  HardDrive,
  Headphones,
  Layers,
  Link2,
  List,
  Loader2,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { useStore } from '../store'
import { useOfflineStore } from '../offline/store'
import { useAudioStore } from '../audio/store'
import { type OfflineBookRecord, formatBytes, getStorageEstimate } from '../offline/db'
import { useBookCoverUrl } from '../offline/covers'
import { useToast } from '../contexts/toast'
import type { Book, PairedBookEntry, ReadStatusFilter, SeriesGroup } from '../types'
import EbookReader from '../components/EbookReader'
import ContinueReadingShelf from '../components/ContinueReadingShelf'
import SeriesView from '../components/SeriesView'
import PairedView from '../components/PairedView'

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
  const [statusFilter, setStatusFilter] = useState<ReadStatusFilter>('')
  const [typeFilter, setTypeFilter] = useState<string>('')
  const [offlineViewMode, setOfflineViewMode] = useState<'list' | 'series' | 'paired'>('list')
  const [selectedSeries, setSelectedSeries] = useState<string>('')
  const [removingId, setRemovingId] = useState<number | null>(null)
  const [confirmClearAll, setConfirmClearAll] = useState(false)
  const [clearingAll, setClearingAll] = useState(false)
  const [storageEstimate, setStorageEstimate] = useState<{ usage: number; quota: number } | null>(null)
  const [activeReaderBook, setActiveReaderBook] = useState<Book | null>(null)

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

  const inProgressBooks = useMemo(() => {
    return downloadedList
      .filter(rec => {
        const b = rec.book
        const p = b.progress ?? 0
        return b.read_status === 'reading' || (p > 0 && p < 0.99 && b.read_status !== 'finished')
      })
      .sort((a, b) => {
        const ta = new Date(a.progressUpdatedAt || a.downloadedAt).getTime()
        const tb = new Date(b.progressUpdatedAt || b.downloadedAt).getTime()
        return tb - ta
      })
      .map(r => r.book)
  }, [downloadedList])

  const filteredBooks = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = downloadedList.filter(rec => {
      const b = rec.book
      if (q) {
        const tagMatch = (b.tags || []).some(t => t.toLowerCase().includes(q))
        const fmtMatch = (b.file_format || '').toLowerCase().includes(q) || (b.audio_format || '').toLowerCase().includes(q)
        const textMatch =
          (b.title || '').toLowerCase().includes(q) ||
          (b.author || '').toLowerCase().includes(q) ||
          (b.series || '').toLowerCase().includes(q) ||
          b.filename.toLowerCase().includes(q)
        if (!textMatch && !tagMatch && !fmtMatch) return false
      }
      if (typeFilter === 'ebook' && b.is_audiobook) return false
      if (typeFilter === 'audiobook' && !b.is_audiobook) return false
      if (typeFilter && typeFilter !== 'ebook' && typeFilter !== 'audiobook') {
        if ((b.file_format || '').toLowerCase() !== typeFilter) return false
      }
      if (statusFilter) {
        const p = b.progress ?? 0
        const isFinished = b.read_status === 'finished' || p >= 0.99
        const isReading = !isFinished && (b.read_status === 'reading' || p > 0)
        if (statusFilter === 'reading' && !isReading) return false
        if (statusFilter === 'finished' && !isFinished) return false
        if (statusFilter === 'unread' && (isReading || isFinished)) return false
      }
      if (selectedSeries) {
        const sname = (b.series || '').trim()
        if (selectedSeries === '__standalone__') {
          if (sname !== '') return false
        } else if (sname !== selectedSeries) {
          return false
        }
      }
      return true
    })

    list.sort((a, b) => {
      if (selectedSeries && selectedSeries !== '__standalone__') {
        const oa = a.book.series_order ?? Number.MAX_SAFE_INTEGER
        const ob = b.book.series_order ?? Number.MAX_SAFE_INTEGER
        if (oa !== ob) return oa - ob
      }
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
  }, [downloadedList, query, sort, typeFilter, statusFilter, selectedSeries])

  const offlineSeriesData = useMemo(() => {
    const groups = new Map<string, OfflineBookRecord[]>()
    let standaloneCount = 0
    for (const rec of filteredBooks) {
      const sname = (rec.book.series || '').trim()
      if (!sname) {
        standaloneCount++
        continue
      }
      const arr = groups.get(sname) ?? []
      arr.push(rec)
      groups.set(sname, arr)
    }
    const series: SeriesGroup[] = []
    for (const [name, recs] of groups.entries()) {
      recs.sort((a, b) => (a.book.series_order ?? 9999) - (b.book.series_order ?? 9999))
      const completed = recs.filter(r => r.book.read_status === 'finished' || (r.book.progress ?? 0) >= 0.99).length
      const inProg = recs.filter(r => {
        const p = r.book.progress ?? 0
        return r.book.read_status === 'reading' || (p > 0 && p < 0.99 && r.book.read_status !== 'finished')
      }).length
      const coverRec = recs.find(r => r.book.cover_filename) ?? recs[0]
      const authors = Array.from(new Set(recs.map(r => r.book.author).filter(Boolean) as string[]))
      series.push({
        name,
        book_count: recs.length,
        completed_count: completed,
        in_progress_count: inProg,
        cover_book_id: coverRec.book.id,
        cover_filename: coverRec.book.cover_filename,
        authors: authors.slice(0, 2),
        is_audiobook_only: recs.every(r => Boolean(r.book.is_audiobook)),
      })
    }
    series.sort((a, b) => a.name.localeCompare(b.name))
    return { series, standaloneCount }
  }, [filteredBooks])

  const offlinePairedBooks = useMemo<PairedBookEntry[]>(() => {
    const byId = new Map<number, Book>()
    for (const rec of filteredBooks) byId.set(rec.book.id, rec.book)
    const seen = new Set<string>()
    const pairs: PairedBookEntry[] = []
    for (const rec of filteredBooks) {
      const b = rec.book
      if (!b.companion_id) continue
      const comp = byId.get(b.companion_id)
      if (!comp || Boolean(comp.is_audiobook) === Boolean(b.is_audiobook)) continue
      const ebook = b.is_audiobook ? comp : b
      const audiobook = b.is_audiobook ? b : comp
      const key = `${ebook.id}-${audiobook.id}`
      if (seen.has(key)) continue
      seen.add(key)
      pairs.push({ ebook, audiobook })
    }
    return pairs
  }, [filteredBooks])

  const handleResetOfflineProgress = async (book: Book) => {
    await useOfflineStore.getState().saveProgress(book.id, {
      progress: 0,
      progress_location: null,
      read_status: 'unread',
    })
    if (!isOffline) {
      queryClient.invalidateQueries({ queryKey: ['books'] })
      queryClient.invalidateQueries({ queryKey: ['in-progress'] })
    }
  }

  const handleOpenBook = (book: Book) => {
    // Use latest book snapshot from offline store so local progress is up to date
    const latest = useOfflineStore.getState().downloadedBooks[book.id]?.book ?? book
    if (latest.is_audiobook) {
      useAudioStore.getState().openBook(latest)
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

      {/* Continue Reading shelf (offline & online) */}
      {!query && !statusFilter && !typeFilter && !selectedSeries && inProgressBooks.length > 0 && (
        <ContinueReadingShelf
          books={inProgressBooks}
          onOpen={handleOpenBook}
          onResetProgress={handleResetOfflineProgress}
        />
      )}

      {/* Search + Filters + Sort (when there are downloaded books) */}
      {downloadedList.length > 0 && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="Search title, author, series, tags, format…"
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

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={typeFilter}
                onChange={e => setTypeFilter(e.target.value)}
                aria-label="Filter offline books by type"
                className="field w-auto"
              >
                <option value="">All Types</option>
                <option value="ebook">Ebooks</option>
                <option value="audiobook">Audiobooks</option>
                <option value="epub">EPUB</option>
                <option value="pdf">PDF</option>
              </select>

              <select
                value={statusFilter}
                onChange={e => setStatusFilter(e.target.value as ReadStatusFilter)}
                aria-label="Filter offline books by status"
                className="field w-auto"
              >
                <option value="">All Statuses</option>
                <option value="reading">In Progress</option>
                <option value="unread">Unread</option>
                <option value="finished">Completed</option>
              </select>

              <select
                value={sort}
                onChange={e => setSort(e.target.value as OfflineSort)}
                aria-label="Sort offline books"
                className="field w-auto"
              >
                <option value="recent">Recently Downloaded</option>
                <option value="size">Largest First</option>
                <option value="title">Title (A–Z)</option>
                <option value="author">Author (A–Z)</option>
              </select>

              <div className="inline-flex h-9 rounded-lg border border-line bg-surface-raised overflow-hidden">
                <button
                  type="button"
                  onClick={() => { setOfflineViewMode('list'); setSelectedSeries('') }}
                  aria-label="List view"
                  title="List view"
                  className={`px-2.5 flex items-center justify-center transition-colors ${offlineViewMode === 'list' ? 'bg-accent text-white' : 'text-ink-muted hover:text-ink'}`}
                >
                  <List size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => { setOfflineViewMode('series'); setSelectedSeries('') }}
                  aria-label="Group by Series"
                  title="Group by Series"
                  className={`px-2.5 flex items-center justify-center border-l border-line transition-colors ${offlineViewMode === 'series' ? 'bg-accent text-white' : 'text-ink-muted hover:text-ink'}`}
                >
                  <Layers size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => { setOfflineViewMode('paired'); setSelectedSeries('') }}
                  aria-label="Paired books view"
                  title="Paired Books"
                  className={`px-2.5 flex items-center justify-center border-l border-line transition-colors ${offlineViewMode === 'paired' ? 'bg-accent text-white' : 'text-ink-muted hover:text-ink'}`}
                >
                  <Link2 size={14} />
                </button>
              </div>
            </div>
          </div>

          {/* Active filter chips */}
          {(query || typeFilter || statusFilter || selectedSeries) && (
            <div className="flex flex-wrap items-center gap-1.5">
              {selectedSeries && (
                <button
                  type="button"
                  onClick={() => setSelectedSeries('')}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-accent/15 text-accent border border-accent/30 hover:bg-accent/25 transition-colors"
                >
                  <span>Series: {selectedSeries === '__standalone__' ? 'Standalone' : selectedSeries}</span>
                  <X size={11} />
                </button>
              )}
              {typeFilter && (
                <button
                  type="button"
                  onClick={() => setTypeFilter('')}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-accent/15 text-accent border border-accent/30 hover:bg-accent/25 transition-colors"
                >
                  <span>Type: {typeFilter.toUpperCase()}</span>
                  <X size={11} />
                </button>
              )}
              {statusFilter && (
                <button
                  type="button"
                  onClick={() => setStatusFilter('')}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-accent/15 text-accent border border-accent/30 hover:bg-accent/25 transition-colors"
                >
                  <span>Status: {statusFilter === 'reading' ? 'In Progress' : statusFilter === 'finished' ? 'Completed' : 'Unread'}</span>
                  <X size={11} />
                </button>
              )}
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-accent/15 text-accent border border-accent/30 hover:bg-accent/25 transition-colors"
                >
                  <span>Search: &ldquo;{query}&rdquo;</span>
                  <X size={11} />
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Book list or Series view or empty state */}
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
      ) : offlineViewMode === 'paired' ? (
        <PairedView
          pairs={offlinePairedBooks}
          onRead={(eb) => handleOpenBook(eb)}
          onListen={(ab) => handleOpenBook(ab)}
        />
      ) : offlineViewMode === 'series' && !selectedSeries ? (
        <SeriesView
          series={offlineSeriesData.series}
          standaloneCount={offlineSeriesData.standaloneCount}
          gridSize={145}
          onSelectSeries={(name) => setSelectedSeries(name)}
          onSelectStandalone={() => setSelectedSeries('__standalone__')}
        />
      ) : filteredBooks.length === 0 ? (
        <div className="card p-8 text-center text-sm text-ink-muted">
          No downloaded books match your current filters.
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {offlineViewMode === 'series' && selectedSeries && (
            <div className="flex items-center gap-2 mb-1">
              <button
                type="button"
                onClick={() => setSelectedSeries('')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-surface-raised border border-line text-ink hover:border-line-strong transition-colors"
              >
                <ArrowLeft size={13} />
                All Series
              </button>
              <h2 className="text-sm font-semibold text-ink truncate">
                {selectedSeries === '__standalone__' ? 'Standalone Books' : selectedSeries}
              </h2>
            </div>
          )}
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
    </div>
  )
}
