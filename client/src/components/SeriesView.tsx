import { useState } from 'react'
import { BookOpen, Headphones, Layers } from 'lucide-react'
import type { Book, SeriesGroup } from '../types'
import { useBookCoverUrl } from '../offline/covers'

interface SeriesViewProps {
  series: SeriesGroup[]
  standaloneCount: number
  gridSize: number
  onSelectSeries: (seriesName: string) => void
  onSelectStandalone: () => void
}

function SeriesCard({
  group,
  onClick,
}: {
  group: SeriesGroup
  onClick: () => void
}) {
  const [imgError, setImgError] = useState(false)
  // Construct a minimal Book-like object so useBookCoverUrl works offline & online
  const fakeBook = {
    id: group.cover_book_id,
    cover_filename: group.cover_filename,
  } as Book
  const coverUrl = useBookCoverUrl(fakeBook, imgError)
  const progressPct = group.book_count > 0 ? Math.round((group.completed_count / group.book_count) * 100) : 0

  return (
    <button
      type="button"
      onClick={onClick}
      className="group text-left flex flex-col rounded-xl overflow-hidden bg-surface-card border border-line hover:border-accent/60 hover:bg-surface-raised transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      {/* Cover with stacked series badge */}
      <div className="relative aspect-[2/3] w-full bg-surface-raised overflow-hidden flex items-center justify-center">
        {coverUrl ? (
          <img
            src={coverUrl}
            alt={group.name}
            onError={() => setImgError(true)}
            className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-200"
            draggable={false}
          />
        ) : group.is_audiobook_only ? (
          <Headphones size={32} className="text-ink-faint" />
        ) : (
          <Layers size={32} className="text-ink-faint" />
        )}

        {/* Book count pill */}
        <span className="absolute top-2 right-2 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-black/75 text-white backdrop-blur-sm">
          {group.book_count} {group.book_count === 1 ? 'book' : 'books'}
        </span>

        {/* Series completion progress bar */}
        {progressPct > 0 && (
          <div className="absolute bottom-0 left-0 right-0 h-1.5 bg-black/50">
            <div className="h-full bg-accent" style={{ width: `${progressPct}%` }} />
          </div>
        )}
      </div>

      {/* Metadata */}
      <div className="p-2.5 flex flex-col gap-0.5 flex-1">
        <p className="text-sm font-medium text-ink line-clamp-2 leading-snug">
          {group.name}
        </p>
        {group.authors.length > 0 && (
          <p className="text-xs text-ink-muted truncate">
            {group.authors.join(', ')}
          </p>
        )}
        <p className="text-[11px] text-ink-faint mt-auto pt-1">
          {group.completed_count} of {group.book_count} read
          {group.in_progress_count > 0 ? ` • ${group.in_progress_count} reading` : ''}
        </p>
      </div>
    </button>
  )
}

export default function SeriesView({
  series,
  standaloneCount,
  gridSize,
  onSelectSeries,
  onSelectStandalone,
}: SeriesViewProps) {
  if (series.length === 0 && standaloneCount === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-24 gap-3 text-ink-muted">
        <Layers className="w-14 h-14 opacity-30" />
        <p className="text-base font-medium">No series or books found</p>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {series.length > 0 && (
        <div>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
              Series ({series.length})
            </h2>
          </div>
          <div
            className="grid gap-3"
            style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${gridSize}px, 1fr))` }}
          >
            {series.map(group => (
              <SeriesCard
                key={group.name}
                group={group}
                onClick={() => onSelectSeries(group.name)}
              />
            ))}
          </div>
        </div>
      )}

      {standaloneCount > 0 && (
        <div className="pt-2 border-t border-line">
          <button
            type="button"
            onClick={onSelectStandalone}
            className="w-full sm:w-auto flex items-center gap-3 px-4 py-3 rounded-xl bg-surface-card border border-line hover:border-accent/60 hover:bg-surface-raised transition-colors text-left"
          >
            <div className="w-10 h-10 rounded-lg bg-surface-raised border border-line flex items-center justify-center text-ink-muted shrink-0">
              <BookOpen size={18} />
            </div>
            <div>
              <p className="text-sm font-medium text-ink">Standalone Books</p>
              <p className="text-xs text-ink-muted">
                {standaloneCount} {standaloneCount === 1 ? 'book' : 'books'} not part of a series — click to browse
              </p>
            </div>
          </button>
        </div>
      )}
    </div>
  )
}
