import { useState } from 'react'
import { BookOpen, Headphones, RotateCcw } from 'lucide-react'
import type { Book } from '../types'
import { useBookCoverUrl } from '../offline/covers'

interface ContinueReadingShelfProps {
  books: Book[]
  onOpen: (book: Book) => void
  onResetProgress: (book: Book) => void
}

function ContinueCard({
  book,
  onOpen,
  onResetProgress,
}: {
  book: Book
  onOpen: (book: Book) => void
  onResetProgress: (book: Book) => void
}) {
  const [imgError, setImgError] = useState(false)
  const coverUrl = useBookCoverUrl(book, imgError)
  const pct = Math.min(100, Math.max(1, Math.round((book.progress ?? 0) * 100)))

  const handleReset = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (window.confirm(`Reset progress for "${book.title || book.filename}" to 0% and remove it from Continue Reading?`)) {
      onResetProgress(book)
    }
  }

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onOpen(book)}
      onKeyDown={e => e.key === 'Enter' && onOpen(book)}
      className="group relative flex items-center gap-3 w-64 sm:w-72 shrink-0 p-2.5 rounded-xl bg-surface-card border border-line hover:border-accent/60 hover:bg-surface-raised transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      {/* Cover thumbnail */}
      <div className="relative w-12 h-[72px] shrink-0 rounded-md overflow-hidden bg-surface-raised border border-line flex items-center justify-center">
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
        <div className="absolute bottom-0 left-0 right-0 h-1 bg-black/50">
          <div className="h-full bg-accent" style={{ width: `${pct}%` }} />
        </div>
      </div>

      {/* Info */}
      <div className="flex-1 min-w-0 flex flex-col justify-between h-[72px] py-0.5">
        <div className="min-w-0 pr-5">
          <p className="text-sm font-medium text-ink truncate leading-snug">
            {book.title || book.filename}
          </p>
          {book.author && (
            <p className="text-xs text-ink-muted truncate mt-0.5">{book.author}</p>
          )}
        </div>

        <div className="flex items-center gap-2">
          <div className="flex-1 h-1.5 rounded-full bg-surface-high overflow-hidden">
            <div className="h-full bg-accent rounded-full transition-all" style={{ width: `${pct}%` }} />
          </div>
          <span className="text-[11px] font-medium text-ink-muted tabular-nums shrink-0">
            {pct}%
          </span>
        </div>
      </div>

      {/* Reset progress button */}
      <button
        type="button"
        onClick={handleReset}
        title="Reset progress"
        aria-label={`Reset progress for ${book.title || book.filename}`}
        className="absolute top-2 right-2 p-1 rounded-md text-ink-faint opacity-70 sm:opacity-0 sm:group-hover:opacity-100 hover:text-danger hover:bg-danger/10 transition-all focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <RotateCcw size={13} />
      </button>
    </div>
  )
}

export default function ContinueReadingShelf({
  books,
  onOpen,
  onResetProgress,
}: ContinueReadingShelfProps) {
  if (books.length === 0) return null

  return (
    <section className="mb-5">
      <div className="flex items-center justify-between mb-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
          Continue Reading
        </h2>
        <span className="text-xs text-ink-faint">{books.length} in progress</span>
      </div>
      <div className="flex gap-3 overflow-x-auto pb-2 -mx-1 px-1">
        {books.map(book => (
          <ContinueCard
            key={book.id}
            book={book}
            onOpen={onOpen}
            onResetProgress={onResetProgress}
          />
        ))}
      </div>
    </section>
  )
}
