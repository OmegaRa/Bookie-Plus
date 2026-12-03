import { useState, useRef, useEffect } from 'react'
import { BookOpen, MoreVertical, Download, Send, Check, CheckSquare, MoreHorizontal, Info, CloudDownload, Trash2, CheckCircle2, X } from 'lucide-react'
import { useQuery, useMutation } from '@tanstack/react-query'
import { Book, EmailAddress } from '../types'
import * as api from '../api/client'
import SendDialog from './SendDialog'
import { useStore } from '../store'
import { useToast } from '../contexts/toast'
import { useOfflineStore } from '../offline/store'
import { formatBytes, isOfflineSupported } from '../offline/db'
import { useBookCoverUrl } from '../offline/covers'

interface BookListItemProps {
  book: Book
  onClick: () => void
}

function formatFileSize(bytes: number | null): string {
  if (bytes === null) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatDate(iso: string | null): string {
  if (!iso) return ''
  try {
    return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
  } catch {
    return iso
  }
}

export default function BookListItem({ book, onClick }: BookListItemProps) {
  const [imgError, setImgError] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [sendOpen, setSendOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const { selectionMode, selectedBookIds, toggleBookSelection, selectRangeBooks, lastSelectedId, visibleBookIds, setSearchQuery, setSelectionMode, setSelectedBookId } = useStore()

  const offlineRecord = useOfflineStore(s => s.downloadedBooks[book.id])
  const activeDownload = useOfflineStore(s => s.activeDownloads[book.id])
  const downloadBook = useOfflineStore(s => s.downloadBook)
  const cancelDownload = useOfflineStore(s => s.cancelDownload)
  const removeBook = useOfflineStore(s => s.removeBook)
  const canSaveOffline = isOfflineSupported(book)

  const coverUrl = useBookCoverUrl(book, imgError)

  const badge = book.file_format ? book.file_format.toUpperCase().replace('.', '') : null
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

  useEffect(() => {
    if (!menuOpen) return
    const handleClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [menuOpen])

  const handleRowClick = (e?: React.MouseEvent) => {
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

  return (
    <>
      <div
        className={[
          'group w-full flex items-center gap-2 px-3 py-2.5 text-left rounded-lg border transition-colors duration-150 min-w-0 relative',
          isSelected
            ? 'bg-accent/10 border-accent/40'
            : 'border-transparent hover:bg-surface-raised hover:border-line',
        ].join(' ')}
      >
        {/* Checkbox in selection mode */}
        {selectionMode && (
          <button
            type="button"
            onClick={e => handleRowClick(e)}
            className={[
              'shrink-0 w-5 h-5 rounded border-2 flex items-center justify-center transition-colors',
              isSelected ? 'bg-accent border-accent' : 'border-line-strong hover:border-accent',
            ].join(' ')}
            aria-label={isSelected ? 'Deselect' : 'Select'}
          >
            {isSelected && <Check size={11} strokeWidth={3} className="text-white" />}
          </button>
        )}

        {/* Main clickable area */}
        <div
          role="button"
          tabIndex={0}
          onClick={e => handleRowClick(e)}
          onKeyDown={e => e.key === 'Enter' && handleRowClick()}
          className="flex items-center gap-3 flex-1 min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded cursor-pointer"
          aria-label={`Open ${book.title ?? book.filename}`}
        >
          {/* Thumbnail */}
          <div className="relative shrink-0 w-10 h-[60px] rounded overflow-hidden bg-surface-raised border border-line flex items-center justify-center">
            {coverUrl ? (
              <img src={coverUrl} alt="" onError={() => setImgError(true)}
                className="w-full h-full object-cover" loading="lazy" draggable={false} />
            ) : (
              <BookOpen size={18} className="text-ink-faint" />
            )}
            {/* Progress bar */}
            {book.progress !== undefined && book.progress > 0 && (
              <div className="absolute bottom-0 left-0 right-0 h-1 bg-black/40 backdrop-blur-sm z-10">
                <div 
                  className="h-full bg-accent transition-all duration-300" 
                  style={{ width: `${Math.min(100, book.progress * 100)}%` }} 
                />
              </div>
            )}
          </div>

          {/* Title + Author */}
          <div className="flex-1 min-w-0 flex flex-col gap-0.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <p className="text-ink text-sm font-medium leading-snug truncate">{book.title ?? book.filename}</p>
              {activeDownload ? (
                <span className="shrink-0 px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-accent/15 text-accent">
                  {activeDownload.progress}%
                </span>
              ) : offlineRecord ? (
                <span
                  className="shrink-0 text-emerald-500"
                  title={`Available offline (${formatBytes(offlineRecord.fileSize + offlineRecord.coverSize)})`}
                >
                  <CheckCircle2 size={14} />
                </span>
              ) : null}
            </div>
            {book.author && (
              <button
                type="button"
                onClick={e => { e.stopPropagation(); setSearchQuery(book.author!) }}
                className="text-ink-muted text-xs truncate text-left [@media(hover:hover)]:hover:text-accent [@media(hover:hover)]:hover:underline transition-colors"
                title={`Filter by ${book.author}`}
              >
                {book.author}
              </button>
            )}
          </div>

          {/* Series */}
          {book.series && (
            <div className="hidden md:flex flex-col items-start shrink-0 w-36">
              <p className="text-ink-muted text-xs truncate w-full" title={book.series}>
                {book.series}
                {book.series_order != null && <span className="ml-1 text-ink-faint">#{book.series_order}</span>}
              </p>
            </div>
          )}

          {/* Format badge */}
          {badge && (
            <span className="hidden sm:inline-flex shrink-0 px-1.5 py-0.5 rounded text-[10px] font-semibold tracking-wide uppercase bg-surface-high text-ink-muted border border-line">
              {badge}
            </span>
          )}

          {/* File size */}
          {book.file_size != null && (
            <span className="hidden sm:inline text-ink-muted text-xs shrink-0 w-16 text-right">
              {formatFileSize(book.file_size)}
            </span>
          )}

          {/* Date added */}
          {book.date_added && (
            <span className="hidden lg:inline text-ink-muted text-xs shrink-0 w-28 text-right">
              {formatDate(book.date_added)}
            </span>
          )}
        </div>

        {/* Three-dot menu — hidden in selection mode */}
        {!selectionMode && (
          <div ref={menuRef} className="relative shrink-0" onClick={e => e.stopPropagation()}>
            <button type="button" onClick={() => setMenuOpen(v => !v)}
              className="w-7 h-7 flex items-center justify-center rounded text-ink-muted hover:text-ink hover:bg-surface-high transition-colors"
              aria-label="Book actions">
              <MoreVertical size={15} />
            </button>

            {menuOpen && (
              <div className="absolute right-0 top-full mt-0.5 w-44 bg-surface-raised border border-line rounded-lg shadow-xl py-1 z-50">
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
            )}
          </div>
        )}
      </div>

      {sendOpen && (
        <SendDialog bookId={book.id} bookTitle={book.title} emailAddresses={emailAddresses} onClose={() => setSendOpen(false)} />
      )}
    </>
  )
}
