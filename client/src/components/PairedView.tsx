import { useState } from 'react'
import { BookOpen, Headphones, Link2 } from 'lucide-react'
import type { Book, PairedBookEntry } from '../types'
import { useBookCoverUrl } from '../offline/covers'

interface PairedViewProps {
  pairs: PairedBookEntry[]
  onRead: (ebook: Book) => void
  onListen: (audiobook: Book) => void
  onOpenDetails?: (book: Book) => void
}

function PairedCard({
  pair,
  onRead,
  onListen,
  onOpenDetails,
}: {
  pair: PairedBookEntry
  onRead: (ebook: Book) => void
  onListen: (audiobook: Book) => void
  onOpenDetails?: (book: Book) => void
}) {
  const { ebook, audiobook } = pair
  const [imgError, setImgError] = useState(false)
  const coverSource = ebook.cover_filename ? ebook : audiobook
  const coverUrl = useBookCoverUrl(coverSource, imgError)

  const progress = Math.max(ebook.progress ?? 0, audiobook.progress ?? 0)
  const pct = Math.min(100, Math.round(progress * 100))
  const ebookFmt = (ebook.file_format || 'ebook').toUpperCase().replace(/^\./, '')
  const audioFmt = (audiobook.audio_format || audiobook.file_format || 'audio').toUpperCase().replace(/^\./, '')

  return (
    <div className="flex items-stretch gap-3 p-3 rounded-xl bg-surface-card border border-line hover:border-line-strong transition-colors">
      {/* Cover */}
      <button
        type="button"
        onClick={() => (onOpenDetails ? onOpenDetails(ebook) : onRead(ebook))}
        className="relative w-16 h-24 shrink-0 rounded-lg overflow-hidden bg-surface-raised border border-line flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        title="Open details"
      >
        {coverUrl ? (
          <img
            src={coverUrl}
            alt={ebook.title ?? ebook.filename}
            onError={() => setImgError(true)}
            className="w-full h-full object-cover"
            draggable={false}
          />
        ) : (
          <Link2 size={22} className="text-ink-faint" />
        )}
        {pct > 0 && (
          <div className="absolute bottom-0 left-0 right-0 h-1 bg-black/50">
            <div className="h-full bg-accent" style={{ width: `${pct}%` }} />
          </div>
        )}
      </button>

      {/* Info + Actions */}
      <div className="flex-1 min-w-0 flex flex-col justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-ink truncate leading-snug">
            {ebook.title || audiobook.title || ebook.filename}
          </p>
          {(ebook.author || audiobook.author) && (
            <p className="text-xs text-ink-muted truncate mt-0.5">
              {ebook.author || audiobook.author}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-1.5 mt-1.5 text-[11px] text-ink-faint">
            <span className="px-1.5 py-0.5 rounded bg-surface-high text-ink-muted font-semibold border border-line">
              {ebookFmt}
            </span>
            <Link2 size={11} className="text-accent shrink-0" />
            <span className="px-1.5 py-0.5 rounded bg-surface-high text-ink-muted font-semibold border border-line">
              {audioFmt}
            </span>
            {pct > 0 && (
              <span className="text-accent font-mono font-medium ml-1">{pct}% synced</span>
            )}
          </div>
        </div>

        {/* Direct Read & Listen switches */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onRead(ebook)}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-surface-raised border border-line text-ink hover:border-accent/60 hover:text-accent transition-colors"
          >
            <BookOpen size={13} />
            Read
          </button>
          <button
            type="button"
            onClick={() => onListen(audiobook)}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-accent/15 border border-accent/35 text-accent hover:bg-accent/25 transition-colors"
          >
            <Headphones size={13} />
            Listen
          </button>
        </div>
      </div>
    </div>
  )
}

export default function PairedView({
  pairs,
  onRead,
  onListen,
  onOpenDetails,
}: PairedViewProps) {
  if (pairs.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-24 gap-3 text-ink-muted text-center px-4">
        <Link2 className="w-14 h-14 opacity-30" />
        <p className="text-base font-medium text-ink">No paired books yet</p>
        <p className="text-sm max-w-md">
          Link an ebook and audiobook in Book Details, or run <strong>Auto-Link Ebooks &amp; Audiobooks</strong> in Settings → Library.
        </p>
      </div>
    )
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
          Paired Books ({pairs.length})
        </h2>
      </div>
      <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
        {pairs.map(pair => (
          <PairedCard
            key={`${pair.ebook.id}-${pair.audiobook.id}`}
            pair={pair}
            onRead={onRead}
            onListen={onListen}
            onOpenDetails={onOpenDetails}
          />
        ))}
      </div>
    </div>
  )
}
