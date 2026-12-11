import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2, BookOpen, ChevronLeft, ChevronRight, ArrowLeft } from 'lucide-react'
import { useStore } from '../store'
import { useOfflineStore } from '../offline/store'
import { useAudioStore } from '../audio/store'
import * as api from '../api/client'
import { Book } from '../types'
import FilterBar from '../components/FilterBar'
import BookCard from '../components/BookCard'
import BookListItem from '../components/BookListItem'
import BookDialog from '../components/BookDialog'
import EbookReader from '../components/EbookReader'
import ContinueReadingShelf from '../components/ContinueReadingShelf'
import SeriesView from '../components/SeriesView'
import PairedView from '../components/PairedView'

function getPageNumbers(current: number, total: number): (number | '…')[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1)
  const result: (number | '…')[] = [1]
  if (current > 3) result.push('…')
  for (let p = Math.max(2, current - 1); p <= Math.min(total - 1, current + 1); p++) {
    result.push(p)
  }
  if (current < total - 2) result.push('…')
  result.push(total)
  return result
}

export default function LibraryPage() {
  const { filters, setFilters, page, setPage, perPage, viewMode, gridSize, selectedBookId, setSelectedBookId, setVisibleBookIds } = useStore()
  const [activeReaderBook, setActiveReaderBook] = useState<Book | null>(null)
  const queryClient = useQueryClient()

  const handleCloseReader = () => {
    setActiveReaderBook(null)
    queryClient.invalidateQueries({ queryKey: ['books'] })
    queryClient.invalidateQueries({ queryKey: ['in-progress'] })
    queryClient.invalidateQueries({ queryKey: ['series-grouped'] })
    queryClient.invalidateQueries({ queryKey: ['paired-books'] })
  }

  const handleResetProgress = async (book: Book) => {
    await useOfflineStore.getState().saveProgress(book.id, {
      progress: 0,
      progress_location: null,
      read_status: 'unread',
    })
    queryClient.invalidateQueries({ queryKey: ['books'] })
    queryClient.invalidateQueries({ queryKey: ['in-progress'] })
    queryClient.invalidateQueries({ queryKey: ['series-grouped'] })
  }

  const handleBookClick = (book: Book) => {
    if (book.is_audiobook) {
      useAudioStore.getState().openBook(book)
    } else if (['epub', 'pdf'].includes(book.file_format?.toLowerCase() || '')) {
      setActiveReaderBook(book)
    } else {
      setSelectedBookId(book.id)
    }
  }

  const isSeriesRoot = viewMode === 'series' && !filters.series
  const isPairedView = viewMode === 'paired'
  const hasFiltering = Boolean(filters.q || filters.format || filters.tag || filters.series || filters.status)

  const { data: inProgressData } = useQuery({
    queryKey: ['in-progress'],
    queryFn: () => api.getInProgressBooks(),
    enabled: !hasFiltering && page === 1 && !isPairedView,
  })

  const { data: pairedData, isFetching: pairedFetching } = useQuery({
    queryKey: ['paired-books', filters.q, filters.tag, filters.series, filters.status, filters.order],
    queryFn: () =>
      api.getPairedBooks({
        q: filters.q || undefined,
        tag: filters.tag || undefined,
        series: filters.series || undefined,
        status: filters.status || undefined,
        order: filters.order,
      }),
    enabled: isPairedView,
    placeholderData: prev => prev,
  })

  const { data: seriesData, isFetching: seriesFetching } = useQuery({
    queryKey: ['series-grouped', filters.q, filters.format, filters.tag, filters.status, filters.order],
    queryFn: () =>
      api.getGroupedSeries({
        q: filters.q || undefined,
        format: filters.format || undefined,
        tag: filters.tag || undefined,
        status: filters.status || undefined,
        order: filters.order,
      }),
    enabled: isSeriesRoot,
    placeholderData: prev => prev,
  })

  const queryKey = ['books', filters, page, perPage]
  const { data, isFetching, isError, error } = useQuery({
    queryKey,
    queryFn: () =>
      api.getBooks({
        page,
        per_page: perPage,
        q: filters.q || undefined,
        format: filters.format || undefined,
        tag: filters.tag || undefined,
        series: filters.series || undefined,
        status: filters.status || undefined,
        sort: filters.sort,
        order: filters.order,
      }),
    enabled: !isSeriesRoot && !isPairedView,
    placeholderData: prev => prev,
  })

  // If the server becomes unreachable mid-session, switch cleanly into offline mode
  useEffect(() => {
    if (isError && api.isNetworkError(error)) {
      useOfflineStore.getState().setServerReachable(false)
    }
  }, [isError, error])

  const books = data?.books ?? []
  const pages = data?.pages ?? 1

  useEffect(() => {
    setVisibleBookIds((data?.books ?? []).map(b => b.id))
  }, [data?.books, setVisibleBookIds])

  const pageNumbers = getPageNumbers(page, pages)

  return (
    <div>
      <FilterBar />

      <div className="px-4 py-4">
        {!hasFiltering && page === 1 && (inProgressData?.books?.length ?? 0) > 0 && (
          <ContinueReadingShelf
            books={inProgressData!.books}
            onOpen={handleBookClick}
            onResetProgress={handleResetProgress}
          />
        )}

        {viewMode === 'series' && filters.series && (
          <div className="flex items-center gap-2 mb-4">
            <button
              type="button"
              onClick={() => setFilters({ series: '' })}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-surface-raised border border-line text-ink hover:border-line-strong transition-colors"
            >
              <ArrowLeft size={13} />
              All Series
            </button>
            <h2 className="text-sm font-semibold text-ink truncate">
              {filters.series === '__standalone__' ? 'Standalone Books' : filters.series}
            </h2>
          </div>
        )}

        {isPairedView ? (
          pairedFetching && !pairedData ? (
            <div className="flex items-center justify-center py-20">
              <Loader2 className="w-8 h-8 text-accent animate-spin" />
            </div>
          ) : (
            <PairedView
              pairs={pairedData?.pairs ?? []}
              onRead={(eb) => handleBookClick(eb)}
              onListen={(ab) => useAudioStore.getState().openBook(ab)}
              onOpenDetails={(b) => setSelectedBookId(b.id)}
            />
          )
        ) : isSeriesRoot ? (
          seriesFetching && !seriesData ? (
            <div className="flex items-center justify-center py-20">
              <Loader2 className="w-8 h-8 text-accent animate-spin" />
            </div>
          ) : (
            <SeriesView
              series={seriesData?.series ?? []}
              standaloneCount={seriesData?.standalone_count ?? 0}
              gridSize={gridSize}
              onSelectSeries={(name) => setFilters({ series: name, sort: 'series', order: 'asc' })}
              onSelectStandalone={() => setFilters({ series: '__standalone__' })}
            />
          )
        ) : (
          <>
        {isFetching && books.length > 0 && (
          <div className="flex justify-center mb-3">
            <Loader2 className="w-5 h-5 text-accent animate-spin" />
          </div>
        )}

        {isError && (
          <div className="flex flex-col items-center justify-center py-20 text-ink-muted">
            <p className="text-sm">{(error as Error).message}</p>
          </div>
        )}

        {isFetching && books.length === 0 && (
          <div className="flex items-center justify-center py-20">
            <Loader2 className="w-8 h-8 text-accent animate-spin" />
          </div>
        )}

        {!isFetching && books.length === 0 && (
          <div className="flex flex-col items-center justify-center py-24 gap-4 text-ink-muted">
            <BookOpen className="w-16 h-16 opacity-30" />
            <p className="text-base font-medium">No books found</p>
            <p className="text-sm">
              {hasFiltering
                ? 'Try clearing your filters.'
                : 'Upload some books to get started.'}
            </p>
          </div>
        )}

        {(viewMode === 'grid' || viewMode === 'series') && books.length > 0 && (
          <div
            className="grid gap-3"
            style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${gridSize}px, 1fr))` }}
          >
            {books.map(book => (
              <BookCard key={book.id} book={book} onClick={() => handleBookClick(book)} />
            ))}
          </div>
        )}

        {viewMode === 'list' && books.length > 0 && (
          <div className="space-y-1">
            {books.map(book => (
              <BookListItem key={book.id} book={book} onClick={() => handleBookClick(book)} />
            ))}
          </div>
        )}

        {pages > 1 && books.length > 0 && (
          <div className="flex items-center justify-center gap-1 mt-6 pb-6">
            <button
              className="btn-outline !px-2 !py-1.5 disabled:opacity-40"
              onClick={() => setPage(page - 1)}
              disabled={page <= 1}
              aria-label="Previous page"
            >
              <ChevronLeft size={14} />
            </button>

            {pageNumbers.map((p, i) =>
              p === '…' ? (
                <span key={`ellipsis-${i}`} className="px-1 text-ink-faint text-sm select-none">…</span>
              ) : (
                <button
                  key={p}
                  onClick={() => setPage(p as number)}
                  className={[
                    'min-w-[2rem] px-2 py-1.5 rounded text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                    page === p
                      ? 'bg-accent text-white font-medium'
                      : 'border border-line text-ink-muted hover:border-line-strong hover:text-ink',
                  ].join(' ')}
                >
                  {p}
                </button>
              )
            )}

            <button
              className="btn-outline !px-2 !py-1.5 disabled:opacity-40"
              onClick={() => setPage(page + 1)}
              disabled={page >= pages}
              aria-label="Next page"
            >
              <ChevronRight size={14} />
            </button>
          </div>
        )}
          </>
        )}
      </div>

      {selectedBookId !== null && (
        <BookDialog
          bookId={selectedBookId}
          onClose={() => setSelectedBookId(null)}
          onDelete={() => setSelectedBookId(null)}
        />
      )}

      {activeReaderBook && (
        <div className="fixed inset-0 z-50 bg-surface-card flex flex-col">
          <div className="flex-1 min-h-0">
            <EbookReader book={activeReaderBook} onClose={handleCloseReader} />
          </div>
        </div>
      )}
    </div>
  )
}
