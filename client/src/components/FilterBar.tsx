import { useState, useEffect, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Grid2x2, List, Layers, Link2, SlidersHorizontal, ChevronDown, X, Trash2, Tag as TagIcon, CheckSquare, CloudDownload, Sparkles } from 'lucide-react'
import { useStore } from '../store'
import { useOfflineStore } from '../offline/store'
import { isOfflineSupported } from '../offline/db'
import { useToast } from '../contexts/toast'
import * as api from '../api/client'
import { Tag } from '../types'
import SearchBar from './SearchBar'
import BulkTagDialog from './BulkTagDialog'

const FORMAT_OPTIONS = [
  { value: '', label: 'All Formats' },
  { value: 'ebook', label: 'All Ebooks' },
  { value: 'audiobook', label: 'All Audiobooks' },
  { value: 'paired', label: 'Paired Only' },
  { value: 'epub', label: 'EPUB' },
  { value: 'pdf', label: 'PDF' },
  { value: 'mobi', label: 'MOBI' },
  { value: 'azw3', label: 'AZW3' },
  { value: 'fb2', label: 'FB2' },
  { value: 'djvu', label: 'DJVU' },
  { value: 'cbz', label: 'CBZ' },
  { value: 'cbr', label: 'CBR' },
  { value: 'txt', label: 'TXT' },
  { value: 'mp3', label: 'MP3' },
  { value: 'm4b', label: 'M4B' },
  { value: 'm4a', label: 'M4A' },
  { value: 'aac', label: 'AAC' },
  { value: 'flac', label: 'FLAC' },
  { value: 'ogg', label: 'OGG' },
  { value: 'wma', label: 'WMA' },
  { value: 'opus', label: 'OPUS' },
]

const STATUS_OPTIONS = [
  { value: '', label: 'All Statuses' },
  { value: 'reading', label: 'In Progress' },
  { value: 'unread', label: 'Unread' },
  { value: 'finished', label: 'Completed' },
]

const SORT_OPTIONS = [
  { value: 'author', label: 'Author' },
  { value: 'title', label: 'Title' },
  { value: 'type', label: 'Type' },
  { value: 'series', label: 'Series' },
  { value: 'published_date', label: 'Published Year' },
  { value: 'date_added', label: 'Date Added' },
  { value: 'file_size', label: 'File Size' },
]

const PER_PAGE_OPTIONS = [10, 25, 50, 100]

const GRID_SIZES = [
  { value: 120, label: 'Small' },
  { value: 160, label: 'Medium' },
  { value: 210, label: 'Large' },
]

const selectCls = [
  'appearance-none px-3 py-1.5 pr-7 rounded border border-line',
  'bg-surface-raised text-ink text-sm',
  'hover:border-line-strong transition-colors',
  'focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent',
  'cursor-pointer',
].join(' ')

function Sel({ children, width = 'w-32' }: { children: React.ReactNode; width?: string }) {
  return (
    <div className={`relative shrink-0 ${width}`}>
      {children}
      <ChevronDown size={12} className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-muted pointer-events-none" />
    </div>
  )
}

export default function FilterBar() {
  const {
    filters, setFilters, viewMode, setViewMode, gridSize, setGridSize,
    perPage, setPerPage,
    selectionMode, selectedBookIds, visibleBookIds, setSelectionMode, clearSelection, selectAllBooks,
  } = useStore()
  // 'filters' | 'views' | null — only one panel open at a time on mobile
  const [mobilePanel, setMobilePanel] = useState<'filters' | 'views' | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [manageTagsOpen, setManageTagsOpen] = useState(false)
  const [fetchingMeta, setFetchingMeta] = useState(false)
  const [fetchMetaProgress, setFetchMetaProgress] = useState<{ done: number; total: number } | null>(null)
  const [savingOffline, setSavingOffline] = useState(false)
  const [saveOfflineProgress, setSaveOfflineProgress] = useState<{ done: number; total: number } | null>(null)
  const [cleaningUp, setCleaningUp] = useState(false)
  const [cleanupProgress, setCleanupProgress] = useState<{ done: number; total: number } | null>(null)
  const qc = useQueryClient()
  const { addToast } = useToast()

  const toggleMobilePanel = (panel: 'filters' | 'views') =>
    setMobilePanel(prev => (prev === panel ? null : panel))

  // Hide filter bar when scrolling down on mobile, reveal on scroll up
  const [barHidden, setBarHidden] = useState(false)
  const lastScrollY = useRef(0)
  const mobilePanelRef = useRef(mobilePanel)
  useEffect(() => { mobilePanelRef.current = mobilePanel }, [mobilePanel])

  useEffect(() => {
    const onScroll = () => {
      if (window.innerWidth >= 1024) { setBarHidden(false); return }
      if (mobilePanelRef.current !== null) { setBarHidden(false); lastScrollY.current = window.scrollY; return }
      const current = window.scrollY
      if (current < 80) { setBarHidden(false); lastScrollY.current = current; return }
      const delta = current - lastScrollY.current
      if (Math.abs(delta) > 6) setBarHidden(delta > 0)
      lastScrollY.current = current
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  const { data: tags = [] } = useQuery<Tag[]>({
    queryKey: ['tags'],
    queryFn: () => api.getTags(),
  })

  const { data: seriesList = [] } = useQuery<string[]>({
    queryKey: ['series'],
    queryFn: () => api.getSeries(),
  })

  const hasActiveFilters =
    filters.format !== '' || filters.tag !== '' || filters.series !== '' ||
    (filters.status ?? '') !== '' ||
    filters.sort !== 'author' || filters.order !== 'asc'

  const clearFilters = () => setFilters({ format: '', tag: '', series: '', status: '', sort: 'author', order: 'asc' })
  const toggleOrder = () => setFilters({ order: filters.order === 'asc' ? 'desc' : 'asc' })

  const handleBulkDelete = async () => {
    if (selectedBookIds.length === 0) return
    if (!window.confirm(`Delete ${selectedBookIds.length} book${selectedBookIds.length !== 1 ? 's' : ''}? This cannot be undone.`)) return
    setDeleting(true)
    try {
      await api.bulkDeleteBooks(selectedBookIds)
      setSelectionMode(false)
      qc.invalidateQueries({ queryKey: ['books'] })
    } finally {
      setDeleting(false)
    }
  }

  const handleBulkSaveOffline = async () => {
    if (selectedBookIds.length === 0 || savingOffline) return
    setSavingOffline(true)
    setSaveOfflineProgress({ done: 0, total: selectedBookIds.length })
    let saved = 0
    let skipped = 0
    const { downloadBook } = useOfflineStore.getState()
    for (let i = 0; i < selectedBookIds.length; i++) {
      const id = selectedBookIds[i]
      try {
        const book = await api.getBook(id)
        if (isOfflineSupported(book)) {
          await downloadBook(book)
          saved++
        } else {
          skipped++
        }
      } catch {
        skipped++
      }
      setSaveOfflineProgress({ done: i + 1, total: selectedBookIds.length })
    }
    setSavingOffline(false)
    setSaveOfflineProgress(null)
    if (saved > 0) {
      addToast('success', `Saved ${saved} ${saved === 1 ? 'book' : 'books'} for offline use${skipped ? ` (${skipped} skipped)` : ''}`)
    } else {
      addToast('info', 'No selected books could be saved offline (supported: EPUB, PDF, audiobooks).')
    }
  }

  const handleBulkCleanup = async () => {
    if (selectedBookIds.length === 0 || cleaningUp) return
    if (!window.confirm(`Clean up ${selectedBookIds.length} selected book${selectedBookIds.length !== 1 ? 's' : ''} (EPUBs only) using your saved EPUB Cleanup steps? Files are modified in place.`)) return
    setCleaningUp(true)
    setCleanupProgress({ done: 0, total: selectedBookIds.length })
    try {
      const res = await api.cleanupInBatches(selectedBookIds, (done, total) => setCleanupProgress({ done, total }))
      qc.invalidateQueries({ queryKey: ['books'] })
      const parts = [`${res.cleaned} cleaned`, `${res.unchanged} already clean`]
      if (res.skipped) parts.push(`${res.skipped} skipped`)
      if (res.errors.length) parts.push(`${res.errors.length} failed`)
      addToast(res.errors.length ? 'info' : 'success', `EPUB cleanup: ${parts.join(', ')}.`)
    } catch (e) {
      addToast('error', (e as Error).message)
    } finally {
      setCleaningUp(false)
      setCleanupProgress(null)
    }
  }

  const handleBulkFetchMetadata = async () => {
    if (selectedBookIds.length === 0 || fetchingMeta) return
    setFetchingMeta(true)
    setFetchMetaProgress({ done: 0, total: selectedBookIds.length })
    // Process one at a time so we can show progress and avoid hammering APIs
    for (let i = 0; i < selectedBookIds.length; i++) {
      try {
        await api.bulkFetchMetadata([selectedBookIds[i]])
      } catch { /* continue on individual failure */ }
      setFetchMetaProgress({ done: i + 1, total: selectedBookIds.length })
    }
    setFetchingMeta(false)
    setFetchMetaProgress(null)
    qc.invalidateQueries({ queryKey: ['books'] })
    qc.invalidateQueries({ queryKey: ['tags'] })
    qc.invalidateQueries({ queryKey: ['series'] })
  }

  const handleSelectAllLibrary = async () => {
    try {
      const { ids } = await api.getBookIds({
        q: filters.q || undefined,
        format: filters.format || undefined,
        tag: filters.tag || undefined,
        series: filters.series || undefined,
      })
      selectAllBooks(ids)
    } catch { /* ignore */ }
  }

  const btnCls = "px-2.5 py-1.5 rounded border border-line bg-surface-raised text-ink-muted text-sm hover:text-ink hover:border-line-strong transition-colors"
  const selectionToolbar = (
    <div className="flex items-center justify-between gap-2 w-full">
      {/* Left: selection helpers */}
      <div className="flex items-center gap-1.5 flex-wrap">
        <span className="text-xs font-semibold text-accent px-2 py-1 rounded bg-accent/10 border border-accent/20">
          {selectedBookIds.length} selected
        </span>
        <button type="button" onClick={() => selectAllBooks(visibleBookIds)} className={btnCls}>Select Page</button>
        <button type="button" onClick={handleSelectAllLibrary} className={btnCls}>Select All</button>
        <button type="button" onClick={clearSelection} className={btnCls}>Clear</button>
      </div>

      {/* Right: actions */}
      <div className="flex items-center gap-1.5 flex-wrap justify-end">
        <button
          type="button"
          onClick={handleBulkSaveOffline}
          disabled={selectedBookIds.length === 0 || savingOffline}
          className={`${btnCls} flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed`}
          title="Save selected books for offline reading"
        >
          <CloudDownload size={13} />
          <span>
            {savingOffline && saveOfflineProgress
              ? `Saving ${saveOfflineProgress.done}/${saveOfflineProgress.total}`
              : 'Save Offline'}
          </span>
        </button>

        <button
          type="button"
          onClick={handleBulkCleanup}
          disabled={selectedBookIds.length === 0 || cleaningUp}
          className={`${btnCls} flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed`}
          title="Run saved EPUB cleanup steps on selected EPUBs"
        >
          <Sparkles size={13} />
          <span>
            {cleaningUp && cleanupProgress
              ? `Cleaning ${cleanupProgress.done}/${cleanupProgress.total}`
              : 'Clean Up'}
          </span>
        </button>

        <button
          type="button"
          onClick={handleBulkFetchMetadata}
          disabled={selectedBookIds.length === 0 || fetchingMeta}
          className={`${btnCls} disabled:opacity-40 disabled:cursor-not-allowed`}
        >
          {fetchingMeta && fetchMetaProgress
            ? `${fetchMetaProgress.done}/${fetchMetaProgress.total}`
            : 'Fetch Metadata'}
        </button>

        <button
          type="button"
          onClick={() => setManageTagsOpen(true)}
          disabled={selectedBookIds.length === 0}
          className={`${btnCls} flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed`}
          title="Manage tags for selected books"
        >
          <TagIcon size={13} />
          <span>Manage Tags</span>
        </button>

        <button
          type="button"
          onClick={handleBulkDelete}
          disabled={selectedBookIds.length === 0 || deleting}
          className="flex items-center gap-1 px-2.5 py-1.5 rounded border border-red-500/40 bg-red-500/10 text-red-400 text-sm hover:bg-red-500/20 hover:border-red-500/60 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <Trash2 size={13} />
          Delete{selectedBookIds.length > 0 ? ` (${selectedBookIds.length})` : ''}
        </button>

        <button
          type="button"
          onClick={() => setSelectionMode(false)}
          className={`flex items-center gap-1 ${btnCls}`}
          aria-label="Exit selection mode"
        >
          <X size={13} />
          Exit
        </button>
      </div>
    </div>
  )

  const filterControls = (
    <div className="flex flex-wrap items-center gap-2">
      <Sel>
        <select
          value={filters.format}
          onChange={e => setFilters({ format: e.target.value })}
          className={`${selectCls} w-full`}
          aria-label="Filter by format"
        >
          {FORMAT_OPTIONS.map(o => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      </Sel>

      <Sel width="w-32">
        <select
          value={filters.status ?? ''}
          onChange={e => setFilters({ status: e.target.value as typeof filters.status })}
          className={`${selectCls} w-full`}
          aria-label="Filter by reading status"
        >
          {STATUS_OPTIONS.map(o => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      </Sel>

      {seriesList.length > 0 && (
        <Sel width="w-32">
          <select
            value={filters.series}
            onChange={e => setFilters({ series: e.target.value })}
            className={`${selectCls} w-full`}
            aria-label="Filter by series"
          >
            <option value="">All Series</option>
            {seriesList.map(s => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </Sel>
      )}

      {tags.length > 0 && (
        <Sel width="w-32">
          <select
            value={filters.tag}
            onChange={e => setFilters({ tag: e.target.value })}
            className={`${selectCls} w-full`}
            aria-label="Filter by tag"
          >
            <option value="">All Tags</option>
            {tags.map(t => (
              <option key={t.id} value={t.name}>{t.name} ({t.book_count})</option>
            ))}
          </select>
        </Sel>
      )}

      <Sel width="w-32">
        <select
          value={filters.sort}
          onChange={e => setFilters({ sort: e.target.value as typeof filters.sort })}
          className={`${selectCls} w-full`}
          aria-label="Sort by"
        >
          {SORT_OPTIONS.map(o => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      </Sel>

      <button
        type="button"
        onClick={toggleOrder}
        className="shrink-0 px-3 py-1.5 rounded border border-line bg-surface-raised text-ink text-sm hover:border-line-strong transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        aria-label={`Sort ${filters.order === 'asc' ? 'ascending' : 'descending'} — click to toggle`}
      >
        {filters.order === 'asc' ? '↑ Asc' : '↓ Desc'}
      </button>

      {hasActiveFilters && (
        <button
          type="button"
          onClick={clearFilters}
          className="shrink-0 flex items-center gap-1 px-2.5 py-1.5 rounded text-sm text-ink-muted border border-line hover:text-ink hover:bg-surface-raised transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          aria-label="Clear all filters"
        >
          <X size={13} />
          Clear
        </button>
      )}
    </div>
  )

  // Shared view controls — used in desktop row and mobile panel
  const viewControls = (
    <div className="flex flex-wrap items-center gap-2">
      {/* Per-page dropdown */}
      <Sel>
        <select
          value={perPage}
          onChange={e => setPerPage(Number(e.target.value))}
          className={`${selectCls} w-full`}
          aria-label="Books per page"
        >
          {PER_PAGE_OPTIONS.map(n => (
            <option key={n} value={n}>{n} / page</option>
          ))}
        </select>
      </Sel>

      {/* Grid size — only in grid mode */}
      {viewMode === 'grid' && (
        <Sel>
          <select
            value={gridSize}
            onChange={e => setGridSize(Number(e.target.value))}
            className={`${selectCls} w-full`}
            aria-label="Grid size"
          >
            {GRID_SIZES.map(s => (
              <option key={s.value} value={s.value}>{s.label}</option>
            ))}
          </select>
        </Sel>
      )}

      {/* View mode toggle: Grid / List / Series */}
      <div className="inline-flex h-8 rounded border border-line bg-surface-raised overflow-hidden">
        <button
          type="button"
          onClick={() => setViewMode('grid')}
          aria-label="Grid view"
          title="Grid view"
          className={`px-2.5 flex items-center justify-center transition-colors ${viewMode === 'grid' ? 'bg-accent text-white' : 'text-ink-muted hover:text-ink'}`}
        >
          <Grid2x2 size={14} />
        </button>
        <button
          type="button"
          onClick={() => setViewMode('list')}
          aria-label="List view"
          title="List view"
          className={`px-2.5 flex items-center justify-center border-l border-line transition-colors ${viewMode === 'list' ? 'bg-accent text-white' : 'text-ink-muted hover:text-ink'}`}
        >
          <List size={14} />
        </button>
        <button
          type="button"
          onClick={() => {
            setViewMode('series')
            if (filters.series) setFilters({ series: '' })
          }}
          aria-label="Series view"
          title="Group by Series"
          className={`px-2.5 flex items-center justify-center border-l border-line transition-colors ${viewMode === 'series' ? 'bg-accent text-white' : 'text-ink-muted hover:text-ink'}`}
        >
          <Layers size={14} />
        </button>
        <button
          type="button"
          onClick={() => setViewMode('paired')}
          aria-label="Paired books view"
          title="Paired Books (Ebook + Audiobook)"
          className={`px-2.5 flex items-center justify-center border-l border-line transition-colors ${viewMode === 'paired' ? 'bg-accent text-white' : 'text-ink-muted hover:text-ink'}`}
        >
          <Link2 size={14} />
        </button>
      </div>

      {/* Select mode button */}
      <button
        type="button"
        onClick={() => setSelectionMode(true)}
        aria-label="Select multiple books"
        className="h-8 px-2.5 rounded border border-line bg-surface-raised text-ink-muted hover:text-ink hover:border-line-strong transition-colors flex items-center gap-1.5 text-xs font-medium focus-visible:outline-none focus:border-accent"
        title="Select books"
      >
        <CheckSquare size={14} />
        <span className="hidden sm:inline">Select</span>
      </button>
    </div>
  )

  return (
    <div className={[
      'sticky top-14 z-30 bg-surface border-b border-line px-4 py-2.5 flex flex-col gap-2',
      'transition-transform duration-300 ease-in-out',
      barHidden ? '-translate-y-full lg:translate-y-0' : 'translate-y-0',
    ].join(' ')}>

      {/* Mobile/tablet: search + panel triggers (hidden in selection mode) */}
      <div className={`lg:hidden flex items-center gap-2${selectionMode ? ' hidden' : ''}`}>
        <div className="flex-1">
          <SearchBar />
        </div>

        {!selectionMode && (
          <>
            {/* Filters trigger */}
            <button
              type="button"
              onClick={() => toggleMobilePanel('filters')}
              className={[
                'relative flex items-center justify-center w-10 h-10 shrink-0 rounded border bg-surface-raised transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                mobilePanel === 'filters'
                  ? 'border-accent text-accent bg-accent/10'
                  : hasActiveFilters
                    ? 'border-accent text-accent'
                    : 'border-line text-ink-muted hover:border-line-strong hover:text-ink',
              ].join(' ')}
              aria-expanded={mobilePanel === 'filters'}
              aria-label="Filters"
            >
              <SlidersHorizontal size={14} />
              {hasActiveFilters && mobilePanel !== 'filters' && (
                <span className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-accent border-2 border-surface" />
              )}
            </button>

            {/* Views trigger */}
            <button
              type="button"
              onClick={() => toggleMobilePanel('views')}
              className={[
                'flex items-center justify-center w-10 h-10 shrink-0 rounded border bg-surface-raised transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                mobilePanel === 'views'
                  ? 'border-accent text-accent bg-accent/10'
                  : 'border-line text-ink-muted hover:border-line-strong hover:text-ink',
              ].join(' ')}
              aria-expanded={mobilePanel === 'views'}
              aria-label="View options"
            >
              {viewMode === 'grid' ? <Grid2x2 size={14} /> : viewMode === 'list' ? <List size={14} /> : viewMode === 'series' ? <Layers size={14} /> : <Link2 size={14} />}
            </button>

            {/* Select trigger */}
            <button
              type="button"
              onClick={() => setSelectionMode(true)}
              className="flex items-center justify-center w-10 h-10 shrink-0 rounded border border-line bg-surface-raised text-ink-muted hover:border-line-strong hover:text-ink transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              aria-label="Select multiple books"
              title="Select books"
            >
              <CheckSquare size={14} />
            </button>
          </>
        )}
      </div>

      {/* Desktop + mobile selection toolbar row */}
      <div className={`flex items-center justify-between gap-3${selectionMode ? '' : ' hidden lg:flex'}`}>
        {selectionMode ? (
          <div className="flex-1 min-w-0">
            {selectionToolbar}
          </div>
        ) : (
          <>
            {/* Desktop: inline filters */}
            <div className="hidden lg:flex flex-1 min-w-0">
              {filterControls}
            </div>

            {/* Desktop: right controls */}
            <div className="hidden lg:flex items-center gap-2 shrink-0">
              {viewControls}
            </div>
          </>
        )}
      </div>

      {/* Mobile: collapsible panels — only one shown at a time */}
      {!selectionMode && mobilePanel === 'filters' && (
        <div className="lg:hidden pb-1">
          {filterControls}
        </div>
      )}
      {!selectionMode && mobilePanel === 'views' && (
        <div className="lg:hidden pb-1">
          {viewControls}
        </div>
      )}

      {/* Active filter chips (quick-clear) */}
      {!selectionMode && (filters.format || filters.status || filters.series || filters.tag || filters.q) && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          {filters.q && (
            <button
              type="button"
              onClick={() => setFilters({ q: '' })}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-accent/15 text-accent border border-accent/30 hover:bg-accent/25 transition-colors"
            >
              <span>Search: &ldquo;{filters.q}&rdquo;</span>
              <X size={11} />
            </button>
          )}
          {filters.format && (
            <button
              type="button"
              onClick={() => setFilters({ format: '' })}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-accent/15 text-accent border border-accent/30 hover:bg-accent/25 transition-colors"
            >
              <span>{FORMAT_OPTIONS.find(o => o.value === filters.format)?.label ?? filters.format.toUpperCase()}</span>
              <X size={11} />
            </button>
          )}
          {filters.status && (
            <button
              type="button"
              onClick={() => setFilters({ status: '' })}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-accent/15 text-accent border border-accent/30 hover:bg-accent/25 transition-colors"
            >
              <span>{STATUS_OPTIONS.find(o => o.value === filters.status)?.label ?? filters.status}</span>
              <X size={11} />
            </button>
          )}
          {filters.series && (
            <button
              type="button"
              onClick={() => setFilters({ series: '' })}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-accent/15 text-accent border border-accent/30 hover:bg-accent/25 transition-colors"
            >
              <span>Series: {filters.series === '__standalone__' ? 'Standalone' : filters.series}</span>
              <X size={11} />
            </button>
          )}
          {filters.tag && (
            <button
              type="button"
              onClick={() => setFilters({ tag: '' })}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-accent/15 text-accent border border-accent/30 hover:bg-accent/25 transition-colors"
            >
              <span>Tag: {filters.tag}</span>
              <X size={11} />
            </button>
          )}
        </div>
      )}

      {/* Bulk Tag Dialog */}
      <BulkTagDialog
        open={manageTagsOpen}
        onClose={() => setManageTagsOpen(false)}
        selectedBookIds={selectedBookIds}
      />
    </div>
  )
}
