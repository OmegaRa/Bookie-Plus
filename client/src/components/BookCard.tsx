import { useState, useRef } from 'react'
import { createPortal } from 'react-dom'
import { BookOpen, MoreVertical, Download, Send, Check, CheckSquare, MoreHorizontal, Headphones, Info, CloudDownload, Trash2, CheckCircle2, X } from 'lucide-react'
import { useQuery, useMutation } from '@tanstack/react-query'
import { Book, EmailAddress } from '../types'
import * as api from '../api/client'
import SendDialog from './SendDialog'
import { useStore } from '../store'
import { useToast } from '../contexts/toast'
import { useOfflineStore } from '../offline/store'
import { formatBytes, isOfflineSupported } from '../offline/db'
import { useBookCoverUrl } from '../offline/covers'

interface BookCardProps {
  book: Book
  onClick: () => void
}

const MENU_WIDTH = 176 // w-44 = 11rem = 176px

export default function BookCard({ book, onClick }: BookCardProps) {
  const [imgError, setImgError] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [menuPos, setMenuPos] = useState({ top: 0, left: 0 })
  const [sendOpen, setSendOpen] = useState(false)
  const btnRef = useRef<HTMLButtonElement>(null)
  const { selectionMode, selectedBookIds, toggleBookSelection, selectRangeBooks, lastSelectedId, visibleBookIds, setSearchQuery, setSelectionMode, setSelectedBookId } = useStore()

  const offlineRecord = useOfflineStore(s => s.downloadedBooks[book.id])
  const activeDownload = useOfflineStore(s => s.activeDownloads[book.id])
  const downloadBook = useOfflineStore(s => s.downloadBook)
  const cancelDownload = useOfflineStore(s => s.cancelDownload)
  const removeBook = useOfflineStore(s => s.removeBook)
  const canSaveOffline = isOfflineSupported(book)

  const coverUrl = useBookCoverUrl(book, imgError)

  const isSelected = selectedBookIds.includes(book.id)

  const { addToast } = useToast()

  const handleSaveOffline = async () => {
    setMenuOpen(false)
    try {
      const rec = await downloadBook(book)
      addToast('success', `Saved "${book.title || book.filename}" for offline reading (${formatBytes(rec.fileSize + rec.coverSize)})`)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Offline download failed'
      if (msg !== 'Download cancelled') {
        addToast('error', msg)
      }
    }
  }

  const handleRemoveOffline = async () => {
    setMenuOpen(false)
    try {
      const freed = await removeBook(book.id)
      addToast('success', `Removed offline copy (${formatBytes(freed)} freed)`)
    } catch (err) {
      addToast('error', err instanceof Error ? err.message : 'Failed to remove offline copy')
    }
  }

  const { data: emailAddresses = [] } = useQuery<EmailAddress[]>({
    queryKey: ['emailAddresses'],
    queryFn: () => api.getEmailAddresses(),
    staleTime: 5 * 60 * 1000,
  })

  const quickSendMutation = useMutation({
    mutationFn: () => api.sendBook(book.id, emailAddresses[0]?.email),
    onSuccess: () => addToast('success', 'Book sent!'),
    onError: (e: Error) => addToast('error', e.message),
  })

  const handleCardClick = (e?: React.MouseEvent) => {
    if (selectionMode) {
      if (e?.shiftKey && lastSelectedId !== null) {
        const fromIdx = visibleBookIds.indexOf(lastSelectedId)
        const toIdx = visibleBookIds.indexOf(book.id)
        if (fromIdx !== -1 && toIdx !== -1) {
          const start = Math.min(fromIdx, toIdx)
          const end = Math.max(fromIdx, toIdx)
          selectRangeBooks(visibleBookIds.slice(start, end + 1))
          return
        }
      }
      toggleBookSelection(book.id)
    } else {
      onClick()
    }
  }

  const openMenu = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (btnRef.current) {
      const rect = btnRef.current.getBoundingClientRect()
      const left = Math.min(rect.left, window.innerWidth - MENU_WIDTH - 8)
      setMenuPos({ top: rect.bottom + 2, left })
    }
    setMenuOpen(v => !v)
  }

  const seriesBadge = book.series_order != null ? `#${book.series_order}` : null

  return (
    <>
      <div
        role="button"
        tabIndex={0}
        onClick={e => handleCardClick(e)}
        onKeyDown={e => e.key === 'Enter' && handleCardClick()}
        className={[
          'group relative flex flex-col w-full text-left',
          'rounded-lg overflow-visible',
          'border transition-all duration-200 ease-out',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
          'cursor-pointer min-w-0',
          isSelected
            ? 'bg-accent/10 border-accent shadow-lg shadow-accent/20'
            : 'bg-surface-card border-line [@media(hover:hover)]:hover:border-line-strong [@media(hover:hover)]:hover:scale-[1.02] active:scale-[0.98]',
        ].join(' ')}
        aria-label={`${selectionMode ? 'Select' : 'Open'} ${book.title ?? book.filename}`}
      >
        {/* Cover */}
        <div className="relative w-full rounded-t-lg overflow-hidden" style={{ paddingBottom: '150%' }}>
          <div className="absolute inset-0">
            {coverUrl ? (
              <img src={coverUrl} alt={book.title ?? book.filename} onError={() => setImgError(true)}
                className="w-full h-full object-cover" loading="lazy" draggable={false} />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center bg-surface-raised gap-2">
                <BookOpen size={32} className="text-ink-faint" />
              </div>
            )}
          </div>

          {seriesBadge && (
            <span className="absolute top-2 right-2 z-10 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-black/60 text-white backdrop-blur-sm border border-white/10">
              {seriesBadge}
            </span>
          )}

          {/* Offline saved or downloading indicator — bottom-left */}
          {activeDownload ? (
            <div
              className={[
                'absolute left-2 z-10 px-1.5 py-0.5 rounded-full bg-black/75 text-white text-[10px] font-semibold backdrop-blur-sm border border-white/15 flex items-center gap-1',
                book.progress !== undefined && book.progress > 0 ? 'bottom-3.5' : 'bottom-2'
              ].join(' ')}
              title={`Downloading for offline (${activeDownload.progress}%)`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-accent animate-pulse" />
              <span>{activeDownload.progress}%</span>
            </div>
          ) : offlineRecord ? (
            <div
              className={[
                'absolute left-2 z-10 flex items-center justify-center w-6 h-6 rounded-full bg-emerald-600/90 text-white backdrop-blur-sm border border-white/20 shadow-sm',
                book.progress !== undefined && book.progress > 0 ? 'bottom-3.5' : 'bottom-2'
              ].join(' ')}
              title={`Available offline (${formatBytes(offlineRecord.fileSize + offlineRecord.coverSize)})`}
            >
              <CheckCircle2 size={13} className="text-white" />
            </div>
          ) : null}

          <div className={[
            'absolute right-2 z-10 flex items-center justify-center w-6 h-6 rounded-full bg-black/60 text-white backdrop-blur-sm border border-white/10 transition-all duration-200',
            book.progress !== undefined && book.progress > 0 ? 'bottom-3.5' : 'bottom-2'
          ].join(' ')} title={book.is_audiobook ? 'Audiobook' : 'Ebook'}>
            {book.is_audiobook ? (
              <Headphones size={12} className="text-white" />
            ) : (
              <BookOpen size={12} className="text-white" />
            )}
          </div>

          {/* Progress bar */}
          {book.progress !== undefined && book.progress > 0 && (
            <div className="absolute bottom-0 left-0 right-0 h-1.5 bg-black/40 backdrop-blur-sm z-10">
              <div 
                className="h-full bg-accent transition-all duration-300" 
                style={{ width: `${Math.min(100, book.progress * 100)}%` }} 
              />
            </div>
          )}
        </div>

        {/* Selection checkbox — top-left, always visible in selection mode */}
        {selectionMode ? (
          <div className="absolute top-1 left-1 z-20">
            <div className={[
              'w-6 h-6 rounded border-2 flex items-center justify-center',
              isSelected ? 'bg-accent border-accent' : 'bg-black/60 border-white/60',
            ].join(' ')}>
              {isSelected && <Check size={12} strokeWidth={3} className="text-white" />}
            </div>
          </div>
        ) : (
          /* Three-dot menu trigger */
          <button
            ref={btnRef}
            type="button"
            onClick={openMenu}
            className="absolute top-1 left-1 z-20 w-7 h-7 flex items-center justify-center rounded bg-black/25 text-white hover:bg-black/45 transition-colors"
            aria-label="Book actions"
          >
            <MoreVertical size={13} />
          </button>
        )}

        {/* Text */}
        <div className="px-2.5 py-2 flex flex-col gap-0.5 min-w-0">
          <p className="text-ink text-sm font-medium leading-snug line-clamp-2 min-h-[2.5em]" title={book.title ?? book.filename}>
            {book.title ?? book.filename}
          </p>
          {book.author && (
            <button
              type="button"
              onClick={e => { e.stopPropagation(); setSearchQuery(book.author!) }}
              className="text-ink-muted text-xs leading-snug truncate text-left [@media(hover:hover)]:hover:text-accent [@media(hover:hover)]:hover:underline transition-colors"
              title={`Filter by ${book.author}`}
            >
              {book.author}
            </button>
          )}
        </div>
      </div>

      {/* Menu rendered in a portal so it's always above every card regardless of stacking context */}
      {menuOpen && createPortal(
        <>
          <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)} aria-hidden />
          <div
            className="fixed z-50 w-44 bg-surface-raised border border-line rounded-lg shadow-xl py-1 book-menu-pop"
            style={{ top: menuPos.top, left: menuPos.left }}
          >
            <button type="button" onClick={() => { setMenuOpen(false); setSelectedBookId(book.id) }}
              className="flex items-center gap-2 w-full px-3 py-2 text-sm text-ink hover:bg-surface-high transition-colors">
              <Info size={14} className="text-ink-muted" /> Edit Metadata
            </button>
            <button type="button" onClick={() => { setMenuOpen(false); setSelectionMode(true); toggleBookSelection(book.id) }}
              className="flex items-center gap-2 w-full px-3 py-2 text-sm text-ink hover:bg-surface-high transition-colors">
              <CheckSquare size={14} className="text-ink-muted" /> Select
            </button>
            {canSaveOffline && (
              activeDownload ? (
                <button type="button" onClick={() => { setMenuOpen(false); cancelDownload(book.id) }}
                  className="flex items-center gap-2 w-full px-3 py-2 text-sm text-danger hover:bg-danger/10 transition-colors">
                  <X size={14} /> Cancel ({activeDownload.progress}%)
                </button>
              ) : offlineRecord ? (
                <button type="button" onClick={handleRemoveOffline}
                  className="flex items-center gap-2 w-full px-3 py-2 text-sm text-danger hover:bg-danger/10 transition-colors">
                  <Trash2 size={14} /> Remove offline
                </button>
              ) : (
                <button type="button" onClick={handleSaveOffline}
                  className="flex items-center gap-2 w-full px-3 py-2 text-sm text-ink hover:bg-surface-high transition-colors">
                  <CloudDownload size={14} className="text-accent" /> Save offline
                </button>
              )
            )}
            <a href={api.getDownloadUrl(book.id)} download onClick={() => setMenuOpen(false)}
              className="flex items-center gap-2 px-3 py-2 text-sm text-ink hover:bg-surface-high transition-colors">
              <Download size={14} className="text-ink-muted" /> Download file
            </a>
            {emailAddresses.length > 0 && (
              <div className="flex items-stretch">
                <button type="button" onClick={() => { setMenuOpen(false); quickSendMutation.mutate() }}
                  className="flex items-center gap-2 flex-[3] px-3 py-2 text-sm text-ink hover:bg-surface-high transition-colors">
                  <Send size={14} className="text-ink-muted" /> Send
                </button>
                <button type="button" onClick={() => { setMenuOpen(false); setSendOpen(true) }}
                  className="flex items-center justify-center flex-1 px-2 py-2 text-ink-muted hover:text-ink hover:bg-surface-high transition-colors border-l border-line"
                  aria-label="Choose recipient">
                  <MoreHorizontal size={14} />
                </button>
              </div>
            )}
          </div>
        </>,
        document.body
      )}

      {sendOpen && (
        <SendDialog bookId={book.id} bookTitle={book.title} emailAddresses={emailAddresses} onClose={() => setSendOpen(false)} />
      )}
    </>
  )
}
