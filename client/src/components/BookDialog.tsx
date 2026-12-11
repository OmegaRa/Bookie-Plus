import { useState, useRef, useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { BookOpen, Trash2, Save, Image, ChevronDown, Check, AlertCircle, X, CloudDownload, CheckCircle2, Sparkles, Link2, Unlink, Headphones } from 'lucide-react'
import * as api from '../api/client'
import { Book, Tag, MetaResult } from '../types'
import { useOfflineStore } from '../offline/store'
import { formatBytes, isOfflineSupported } from '../offline/db'
import { useToast } from '../contexts/toast'
import Dialog from './Dialog'
import MetaDialog from './MetaDialog'
import CoverDialog from './CoverDialog'
import { useAudioStore } from '../audio/store'
import EbookReader from './EbookReader'
import Spinner from './Spinner'

interface BookDialogProps {
  bookId: number
  onClose: () => void
  onDelete: () => void
}

function formatFileSize(bytes: number | null): string {
  if (bytes === null) return 'Unknown size'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatDuration(seconds: number | null): string {
  if (seconds === null || isNaN(seconds)) return 'Unknown duration'
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  if (hours > 0) {
    return `${hours}h ${minutes}m`
  }
  return `${minutes}m`
}

interface TagDropdownProps {
  bookId: number
  allTags: Tag[]
  bookTags: string[]
  onTagAdded: (name: string) => void
  onTagRemoved: (tagId: number, name: string) => void
}

function TagDropdown({ allTags, bookTags, onTagAdded, onTagRemoved }: TagDropdownProps) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const handleClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [open])

  const handleToggle = (tag: Tag) => {
    if (bookTags.includes(tag.name)) onTagRemoved(tag.id, tag.name)
    else onTagAdded(tag.name)
  }

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        className="flex items-center justify-between gap-2 w-full px-3 py-2 rounded bg-surface-raised border border-line text-sm text-ink hover:border-line-strong transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <span className={`truncate ${bookTags.length > 0 ? 'text-ink' : 'text-ink-muted'}`}>
          {bookTags.length > 0 ? bookTags.join(', ') : 'Add a Tag'}
        </span>
        <ChevronDown size={14} className={`text-ink-muted shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="absolute z-20 left-0 right-0 mt-1 max-h-48 overflow-y-auto rounded-lg border border-line bg-surface-raised shadow-xl shadow-black/40">
          {allTags.length === 0 && bookTags.length === 0 ? (
            <p className="px-3 py-2 text-xs text-ink-muted">No tags available</p>
          ) : (
            <>
              {/* Pending new tags (e.g. suggested from metadata) that don't exist in allTags yet */}
              {bookTags
                .filter(name => !allTags.some(t => t.name.toLowerCase() === name.toLowerCase()))
                .map(name => (
                  <button key={`new-${name}`} type="button" onClick={() => onTagRemoved(-1, name)}
                    className="flex items-center gap-2 w-full px-3 py-2 text-sm text-ink hover:bg-surface-high transition-colors">
                    <span className="flex items-center justify-center w-4 h-4 rounded border shrink-0 bg-accent border-accent">
                      <Check size={10} strokeWidth={3} className="text-white" />
                    </span>
                    <span className="flex-1 text-left truncate">{name}</span>
                    <span className="text-accent text-[10px] font-semibold uppercase tracking-wide">new</span>
                  </button>
                ))}
              {allTags.map(tag => {
                const checked = bookTags.some(t => t.toLowerCase() === tag.name.toLowerCase())
                return (
                  <button key={tag.id} type="button" onClick={() => handleToggle(tag)}
                    className="flex items-center gap-2 w-full px-3 py-2 text-sm text-ink hover:bg-surface-high transition-colors">
                    <span className={['flex items-center justify-center w-4 h-4 rounded border shrink-0', checked ? 'bg-accent border-accent' : 'border-line-strong'].join(' ')}>
                      {checked && <Check size={10} strokeWidth={3} className="text-white" />}
                    </span>
                    <span className="flex-1 text-left truncate">{tag.name}</span>
                    <span className="text-ink-faint text-xs">{tag.book_count}</span>
                  </button>
                )
              })}
            </>
          )}
        </div>
      )}
    </div>
  )
}

export default function BookDialog({ bookId, onClose, onDelete }: BookDialogProps) {
  const qc = useQueryClient()
  const { addToast } = useToast()

  const offlineRecord = useOfflineStore(s => s.downloadedBooks[bookId])
  const activeDownload = useOfflineStore(s => s.activeDownloads[bookId])
  const downloadBook = useOfflineStore(s => s.downloadBook)
  const cancelDownload = useOfflineStore(s => s.cancelDownload)
  const removeBook = useOfflineStore(s => s.removeBook)

  const { data: book, isLoading, isError } = useQuery<Book>({
    queryKey: ['book', bookId],
    queryFn: () => api.getBook(bookId),
  })

  const { data: allTags = [] } = useQuery<Tag[]>({
    queryKey: ['tags'],
    queryFn: () => api.getTags(),
  })

  const { data: settings } = useQuery({
    queryKey: ['settings'],
    queryFn: api.getSettings,
    staleTime: 60_000,
  })

  const [title, setTitle] = useState('')
  const [author, setAuthor] = useState('')
  const [publishedDate, setPublishedDate] = useState('')
  const [series, setSeries] = useState('')
  const [seriesOrder, setSeriesOrder] = useState('')
  const [narrator, setNarrator] = useState('')
  const [imgError, setImgError] = useState(false)

  // Pending tag changes — only committed when Save is clicked
  const [pendingTagsAdded, setPendingTagsAdded] = useState<string[]>([])
  const [pendingTagsRemoved, setPendingTagsRemoved] = useState<string[]>([])

  // Pending cover — set from CoverDialog selection or metadata result
  // pendingCoverUrl: a remote URL to apply on save
  // pendingCoverFile: a local file to upload on save
  // pendingCoverPreview: object URL for file preview (managed separately)
  const [pendingCoverUrl, setPendingCoverUrl] = useState<string | null>(null)
  const [pendingCoverFile, setPendingCoverFile] = useState<File | null>(null)
  const [pendingCoverPreview, setPendingCoverPreview] = useState<string | null>(null)
  const objectUrlRef = useRef<string | null>(null)

  const [showMetaDialog, setShowMetaDialog] = useState(false)
  const [showCoverDialog, setShowCoverDialog] = useState(false)
  const [showReader, setShowReader] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [linkingCompanion, setLinkingCompanion] = useState(false)
  const [selectedCompanionId, setSelectedCompanionId] = useState<string>('')

  const { data: companionData, refetch: refetchCompanion } = useQuery({
    queryKey: ['book-companion', bookId],
    queryFn: () => api.getBookCompanion(bookId),
    enabled: Boolean(bookId),
  })

  const handleLinkCompanion = async (targetId: number | null) => {
    setLinkingCompanion(true)
    try {
      await api.setBookCompanion(bookId, targetId)
      await refetchCompanion()
      qc.invalidateQueries({ queryKey: ['book', bookId] })
      qc.invalidateQueries({ queryKey: ['books'] })
      setSelectedCompanionId('')
      addToast('success', targetId ? 'Linked companion — progress will now stay in sync.' : 'Unlinked companion.')
    } catch (err) {
      addToast('error', err instanceof Error ? err.message : 'Failed to update companion link')
    } finally {
      setLinkingCompanion(false)
    }
  }

  // Clean up object URLs on unmount
  useEffect(() => {
    return () => { if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current) }
  }, [])

  // Populate form when book loads (or bookId changes)
  useEffect(() => {
    if (book) {
      setTitle(book.title ?? '')
      setAuthor(book.author ?? '')
      setPublishedDate(book.published_date ?? '')
      setSeries(book.series ?? '')
      setSeriesOrder(book.series_order != null ? String(book.series_order) : '')
      setNarrator(book.narrator ?? '')
      setImgError(false)
      setPendingTagsAdded([])
      setPendingTagsRemoved([])
    }
  }, [book])

  // Derived: tags shown in the UI — server state + pending local changes
  const displayTags = book
    ? [...book.tags.filter(t => !pendingTagsRemoved.includes(t)), ...pendingTagsAdded]
    : []

  function handleTagAdded(name: string) {
    const low = name.toLowerCase()
    if (pendingTagsRemoved.some(t => t.toLowerCase() === low)) {
      setPendingTagsRemoved(prev => prev.filter(t => t.toLowerCase() !== low))
    } else if (!displayTags.some(t => t.toLowerCase() === low)) {
      setPendingTagsAdded(prev => (prev.some(t => t.toLowerCase() === low) ? prev : [...prev, name]))
    }
  }

  function handleTagRemoved(_tagId: number, name: string) {
    if (pendingTagsAdded.includes(name)) {
      setPendingTagsAdded(prev => prev.filter(t => t !== name))
    } else {
      setPendingTagsRemoved(prev => [...prev, name])
    }
  }

  function setPendingCover(cover: { url: string } | { file: File }) {
    // Clean up any previous object URL
    if (objectUrlRef.current) { URL.revokeObjectURL(objectUrlRef.current); objectUrlRef.current = null }
    if ('file' in cover) {
      const objUrl = URL.createObjectURL(cover.file)
      objectUrlRef.current = objUrl
      setPendingCoverFile(cover.file)
      setPendingCoverUrl(null)
      setPendingCoverPreview(objUrl)
    } else {
      setPendingCoverFile(null)
      setPendingCoverUrl(cover.url)
      setPendingCoverPreview(cover.url)
    }
    setImgError(false)
  }

  function clearPendingCover() {
    if (objectUrlRef.current) { URL.revokeObjectURL(objectUrlRef.current); objectUrlRef.current = null }
    setPendingCoverFile(null)
    setPendingCoverUrl(null)
    setPendingCoverPreview(null)
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      const updated = await api.updateBook(bookId, {
        title: title || null,
        author: author || null,
        published_date: publishedDate || null,
        series: series || null,
        series_order: seriesOrder !== '' ? Number(seriesOrder) : null,
        narrator: book?.is_audiobook ? (narrator || null) : undefined,
      })
      // Apply pending cover if any
      if (pendingCoverFile) {
        await api.uploadCoverFile(bookId, pendingCoverFile).catch(() => {})
        if (book?.file_format?.toLowerCase() === 'epub') {
          await api.embedCover(bookId).catch(() => {})
        }
      } else if (pendingCoverUrl) {
        await api.setCoverFromUrl(bookId, pendingCoverUrl).catch(() => {})
      }
      // Apply pending tag changes
      for (const name of pendingTagsAdded) {
        await api.addBookTag(bookId, name).catch(() => {})
      }
      for (const name of pendingTagsRemoved) {
        const tagObj = allTags.find(t => t.name === name)
        if (tagObj) await api.removeBookTag(bookId, tagObj.id).catch(() => {})
      }
      // Fetch the book once all writes are done so onSuccess has the final
      // cover_filename and date_modified, not the pre-cover-upload snapshot.
      return api.getBook(bookId)
    },
    onSuccess: (updated) => {
      // Immediately patch text metadata in every active books-list cache so the
      // grid reflects changes as soon as the dialog closes, without waiting for
      // the background refetch to complete.
      qc.setQueriesData<{ books: Book[]; total: number; pages: number; page: number }>(
        { queryKey: ['books'] },
        old => old ? { ...old, books: old.books.map(b => b.id === bookId ? { ...b, ...updated } : b) } : old,
      )
      qc.setQueryData(['book', bookId], updated)
      // Background refetch to pick up cover_filename / tag / series changes from the server
      qc.invalidateQueries({ queryKey: ['books'] })
      qc.invalidateQueries({ queryKey: ['book', bookId] })
      qc.invalidateQueries({ queryKey: ['tags'] })
      qc.invalidateQueries({ queryKey: ['series'] })
      onClose()
    },
    onError: () => {},
  })

  const deleteMutation = useMutation({
    mutationFn: () => api.deleteBook(bookId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['books'] })
      onDelete()
    },
  })

  const cleanupMutation = useMutation({
    mutationFn: () => api.cleanupBook(bookId),
    onSuccess: ({ actions, book: updated }) => {
      qc.setQueryData(['book', bookId], updated)
      qc.invalidateQueries({ queryKey: ['books'] })
      if (actions.length > 0) {
        addToast('success', actions.join(' · '))
      } else {
        addToast('info', 'EPUB is already clean — no changes needed.')
      }
    },
    onError: (e: Error) => addToast('error', e.message),
  })

  const handleDelete = () => {
    if (!confirmDelete) { setConfirmDelete(true); return }
    deleteMutation.mutate()
  }

  // Cover preview: pending takes priority, then stored cover
  const coverUrl = pendingCoverPreview
    ?? (book?.cover_filename && !imgError ? `/api/books/${bookId}/cover?t=${book?.date_modified ?? ''}` : null)

  const isSaving = saveMutation.isPending
  const isDeleting = deleteMutation.isPending

  // Check if book is a readable ebook format
  const isReadableFormat = book && ['epub', 'pdf'].includes(book.file_format?.toLowerCase() || '')
  const canSaveOffline = book ? isOfflineSupported(book) : false

  const handleSaveOffline = async () => {
    if (!book) return
    try {
      const rec = await downloadBook(book)
      addToast('success', `Saved "${book.title || book.filename}" for offline use (${formatBytes(rec.fileSize + rec.coverSize)})`)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Offline download failed'
      if (msg !== 'Download cancelled') addToast('error', msg)
    }
  }

  const handleRemoveOffline = async () => {
    try {
      const freed = await removeBook(bookId)
      addToast('success', `Removed offline copy from this device (${formatBytes(freed)} freed)`)
    } catch (err) {
      addToast('error', err instanceof Error ? err.message : 'Failed to remove offline copy')
    }
  }

  const footer = (
    <div className="flex items-center justify-between gap-3">
      <button
        type="button"
        onClick={handleDelete}
        disabled={isDeleting}
        onBlur={() => setConfirmDelete(false)}
        className={[
          'flex items-center gap-1.5 px-3 py-2 rounded text-sm font-medium',
          'transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger',
          confirmDelete ? 'bg-danger text-white hover:bg-danger/80' : 'text-danger border border-danger/40 hover:bg-danger/10',
        ].join(' ')}
      >
        {isDeleting ? <Spinner size={14} /> : <Trash2 size={14} />}
        {confirmDelete ? 'Confirm Delete' : 'Delete'}
      </button>

      <div className="flex items-center gap-2">
        {isReadableFormat && (
          <button
            type="button"
            onClick={() => setShowReader(true)}
            className="px-3 py-2 rounded text-sm font-medium text-ink border border-accent bg-accent/10 hover:bg-accent/20 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            Read
          </button>
        )}
        {book?.is_audiobook && (
          <button
            type="button"
            onClick={() => {
              if (book) {
                useAudioStore.getState().openBook(book)
                onClose()
              }
            }}
            className="px-3 py-2 rounded text-sm font-medium text-ink border border-accent bg-accent/10 hover:bg-accent/20 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            Listen
          </button>
        )}
        {book?.file_format?.toLowerCase() === 'epub' && (
          <button
            type="button"
            onClick={() => cleanupMutation.mutate()}
            disabled={cleanupMutation.isPending || isSaving}
            title="Run enabled EPUB cleanup steps on this file"
            className="flex items-center gap-1.5 px-3 py-2 rounded text-sm font-medium text-ink border border-line hover:bg-surface-raised transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60"
          >
            {cleanupMutation.isPending ? <Spinner size={14} /> : <Sparkles size={14} className="text-accent" />}
            {cleanupMutation.isPending ? 'Cleaning…' : 'Clean Up'}
          </button>
        )}
        <button
          type="button"
          onClick={() => setShowMetaDialog(true)}
          className="px-3 py-2 rounded text-sm font-medium text-ink border border-line hover:bg-surface-raised transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          Fetch Metadata
        </button>
        <button
          type="button"
          onClick={() => saveMutation.mutate()}
          disabled={isSaving}
          className="flex items-center gap-1.5 px-4 py-2 rounded text-sm font-medium bg-accent hover:bg-accent-hover text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60"
        >
          {isSaving ? <Spinner size={14} className="text-white" /> : <Save size={14} />}
          Save
        </button>
      </div>
    </div>
  )

  return (
    <>
      <Dialog open onClose={onClose} title="Book Details" footer={footer} wide>
        {isLoading && (
          <div className="flex items-center justify-center py-16"><Spinner size={32} /></div>
        )}

        {isError && (
          <div className="flex flex-col items-center justify-center py-16 gap-3 text-ink-muted">
            <AlertCircle size={32} className="text-danger" />
            <p className="text-sm">Failed to load book details.</p>
          </div>
        )}

        {book && (
          <div className="p-5 flex flex-col gap-6">
            

            <div className="flex flex-col sm:flex-row gap-6">
              {/* Cover column */}
              <div className="shrink-0 flex flex-col items-center gap-3 w-1/2 mx-auto sm:mx-0 sm:w-40">
              <div className="w-full aspect-[2/3] rounded-lg overflow-hidden bg-surface-raised border border-line flex items-center justify-center">
                {coverUrl ? (
                  <img
                    src={coverUrl}
                    alt={book.title ?? book.filename}
                    onError={() => { if (!pendingCoverPreview) setImgError(true) }}
                    className="w-full h-full object-cover"
                    draggable={false}
                  />
                ) : (
                  <BookOpen size={40} className="text-ink-faint" />
                )}
              </div>
              {pendingCoverPreview && (
                <div className="flex flex-col items-center gap-1 w-full">
                  <p className="text-[10px] text-accent text-center leading-tight">New cover selected — click Save to apply</p>
                  <button
                    type="button"
                    onClick={clearPendingCover}
                    className="text-[10px] text-ink-muted hover:text-ink underline"
                  >
                    Clear
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={() => setShowCoverDialog(true)}
                className="flex items-center gap-1.5 w-full justify-center px-3 py-1.5 rounded text-xs font-medium text-ink-muted border border-line hover:bg-surface-raised hover:text-ink transition-colors"
              >
                <Image size={12} />
                Change Cover
              </button>
            </div>

            {/* Fields column */}
            <div className="flex-1 min-w-0 flex flex-col gap-4">
              <div className="grid grid-cols-5 gap-3">
                <div className="col-span-3 flex flex-col gap-1">
                  <label className="text-xs font-medium text-ink-muted uppercase tracking-wide">Title</label>
                  <input type="text" value={title} onChange={e => setTitle(e.target.value)} placeholder="Unknown title" className="field" />
                </div>
                <div className="col-span-2 flex flex-col gap-1">
                  <label className="text-xs font-medium text-ink-muted uppercase tracking-wide">Author</label>
                  <input type="text" value={author} onChange={e => setAuthor(e.target.value)} placeholder="Unknown author" className="field" />
                </div>
              </div>

              {book.is_audiobook && (
                <div className="flex flex-col gap-1">
                  <label className="text-xs font-medium text-ink-muted uppercase tracking-wide">Narrator</label>
                  <input type="text" value={narrator} onChange={e => setNarrator(e.target.value)} placeholder="Unknown narrator" className="field" />
                </div>
              )}

              <div className="grid grid-cols-10 gap-3">
                <div className="col-span-2 flex flex-col gap-1">
                  <label className="text-xs font-medium text-ink-muted uppercase tracking-wide">Year</label>
                  <input type="text" value={publishedDate} onChange={e => setPublishedDate(e.target.value)} placeholder="YYYY" className="field" />
                </div>
                <div className="col-span-6 flex flex-col gap-1">
                  <label className="text-xs font-medium text-ink-muted uppercase tracking-wide">Series</label>
                  <input type="text" value={series} onChange={e => setSeries(e.target.value)} placeholder="Series name" className="field" />
                </div>
                <div className="col-span-2 flex flex-col gap-1">
                  <label className="text-xs font-medium text-ink-muted uppercase tracking-wide">Order</label>
                  <input type="number" value={seriesOrder} onChange={e => setSeriesOrder(e.target.value)} placeholder="—" min={0} step={0.1} className="field" />
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-xs font-medium text-ink-muted uppercase tracking-wide">Tags</label>
                <TagDropdown
                  bookId={bookId} allTags={allTags} bookTags={displayTags}
                  onTagAdded={handleTagAdded}
                  onTagRemoved={handleTagRemoved}
                />
              </div>

              {saveMutation.isError && (
                <div className="flex items-center gap-2 text-xs text-danger">
                  <AlertCircle size={12} />
                  Failed to save changes. Please try again.
                </div>
              )}
            </div>
            </div>
          </div>
        )}

        {/* Companion Progress Sync (Ebook <-> Audiobook) */}
        {book && companionData && (
          <div className="mx-5 mb-3 px-3 py-2.5 rounded-lg bg-surface-raised border border-line flex flex-col gap-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Link2 size={14} className="text-accent shrink-0" />
                {companionData.companion ? (
                  <div className="min-w-0">
                    <span className="text-ink-muted">Synced {book.is_audiobook ? 'Ebook' : 'Audiobook'}: </span>
                    <span className="font-medium text-ink truncate">
                      {companionData.companion.title || companionData.companion.filename}
                    </span>
                    <span className="text-ink-faint ml-1.5 uppercase">
                      ({(companionData.companion.audio_format || companionData.companion.file_format || '').replace(/^\./, '')}
                      {companionData.companion.progress ? ` · ${Math.round(companionData.companion.progress * 100)}%` : ''})
                    </span>
                  </div>
                ) : (
                  <span className="text-ink-muted">
                    Sync progress with a matching {book.is_audiobook ? 'ebook' : 'audiobook'}
                  </span>
                )}
              </div>

              {companionData.companion && (
                <div className="flex items-center gap-1.5 shrink-0">
                  {companionData.companion.is_audiobook ? (
                    <button
                      type="button"
                      onClick={() => {
                        useAudioStore.getState().openBook(companionData.companion!)
                        onClose()
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded font-medium text-accent border border-accent/40 bg-accent/10 hover:bg-accent/20 transition-colors"
                    >
                      <Headphones size={12} />
                      Listen
                    </button>
                  ) : null}
                  <button
                    type="button"
                    disabled={linkingCompanion}
                    onClick={() => handleLinkCompanion(null)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded font-medium text-ink-muted border border-line hover:text-danger hover:border-danger/30 hover:bg-danger/10 transition-colors disabled:opacity-50"
                  >
                    <Unlink size={12} />
                    Unlink
                  </button>
                </div>
              )}
            </div>

            {!companionData.companion && (
              <div className="flex flex-col gap-2">
                {companionData.candidates.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-accent/10 border border-accent/25">
                    <span className="text-ink truncate">
                      Suggested: <strong className="font-medium">{companionData.candidates[0].book.title || companionData.candidates[0].book.filename}</strong>
                      <span className="text-ink-muted uppercase ml-1">
                        ({(companionData.candidates[0].book.audio_format || companionData.candidates[0].book.file_format || '').replace(/^\./, '')})
                      </span>
                    </span>
                    <button
                      type="button"
                      disabled={linkingCompanion}
                      onClick={() => handleLinkCompanion(companionData.candidates[0].book.id)}
                      className="shrink-0 px-2.5 py-1 rounded font-medium bg-accent text-white hover:bg-accent-hover transition-colors disabled:opacity-50"
                    >
                      Link Match
                    </button>
                  </div>
                )}

                {companionData.available.length > 0 && (
                  <div className="flex items-center gap-2">
                    <select
                      value={selectedCompanionId}
                      onChange={e => setSelectedCompanionId(e.target.value)}
                      className="field !py-1 !text-xs flex-1"
                      aria-label={`Select ${book.is_audiobook ? 'ebook' : 'audiobook'} to link`}
                    >
                      <option value="">Choose {book.is_audiobook ? 'an ebook' : 'an audiobook'} manually…</option>
                      {companionData.available.map(opt => (
                        <option key={opt.id} value={opt.id}>
                          {opt.title}{opt.author ? ` — ${opt.author}` : ''} ({(opt.audio_format || opt.file_format || '').toUpperCase()})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!selectedCompanionId || linkingCompanion}
                      onClick={() => handleLinkCompanion(Number(selectedCompanionId))}
                      className="px-2.5 py-1 rounded font-medium border border-line bg-surface-card text-ink hover:border-line-strong disabled:opacity-40 transition-colors shrink-0"
                    >
                      Link
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Offline availability bar */}
        {book && canSaveOffline && (
          <div className="mx-5 mb-3 px-3 py-2.5 rounded-lg bg-surface-raised border border-line flex flex-wrap items-center justify-between gap-2 text-xs">
            {activeDownload ? (
              <div className="flex-1 flex flex-col gap-1.5 min-w-[180px]">
                <div className="flex items-center justify-between text-ink">
                  <span className="font-medium">Saving for offline… {activeDownload.progress}%</span>
                  <button
                    type="button"
                    onClick={() => cancelDownload(book.id)}
                    className="text-danger hover:underline font-medium"
                  >
                    Cancel
                  </button>
                </div>
                <div className="w-full h-1.5 rounded-full bg-surface-high overflow-hidden">
                  <div
                    className="h-full bg-accent transition-all duration-150"
                    style={{ width: `${Math.max(4, activeDownload.progress)}%` }}
                  />
                </div>
              </div>
            ) : offlineRecord ? (
              <>
                <div className="flex items-center gap-2 text-emerald-500 font-medium">
                  <CheckCircle2 size={14} />
                  <span>
                    Saved on this device ({formatBytes(offlineRecord.fileSize + offlineRecord.coverSize)})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleRemoveOffline}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium text-danger border border-danger/30 hover:bg-danger/10 transition-colors"
                >
                  <Trash2 size={12} />
                  Remove from device
                </button>
              </>
            ) : (
              <>
                <span className="text-ink-muted">
                  Not saved on this device for offline {book.is_audiobook ? 'listening' : 'reading'}
                </span>
                <button
                  type="button"
                  onClick={handleSaveOffline}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium text-accent border border-accent/40 bg-accent/10 hover:bg-accent/20 transition-colors"
                >
                  <CloudDownload size={13} />
                  Save offline
                </button>
              </>
            )}
          </div>
        )}

        {/* File info bar — filename + size only */}
        {book && (
          <div className="mx-5 mb-5 px-3 py-2 rounded-lg bg-surface-raised border border-line flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-muted">
            <span className="truncate font-mono flex-1 min-w-0">{book.filename}</span>
            {book.is_audiobook && book.duration && (
              <span>Duration: {formatDuration(book.duration)}</span>
            )}
            <span>{formatFileSize(book.file_size)}</span>
          </div>
        )}
      </Dialog>

      {showCoverDialog && book && (
        <CoverDialog
          bookTitle={book.title ?? undefined}
          bookAuthor={book.author ?? undefined}
          onClose={() => setShowCoverDialog(false)}
          onSelected={cover => { setPendingCover(cover); setShowCoverDialog(false) }}
        />
      )}

      {showMetaDialog && book && (
        <MetaDialog
          bookTitle={book.title ?? book.filename}
          bookAuthor={book.author ?? undefined}
          onClose={() => setShowMetaDialog(false)}
          onApplied={(result: MetaResult) => {
            if (result.title) setTitle(result.title)
            if (result.author) setAuthor(result.author)
            if (result.published_date) setPublishedDate(result.published_date)
            if (result.series) setSeries(result.series)
            if (result.series_order != null) setSeriesOrder(String(result.series_order))
            // Apply cover from metadata if setting is on (default: apply unless explicitly disabled)
            const applyCover = settings?.apply_meta_cover !== 'false'
            if (applyCover && result.cover_url) setPendingCover({ url: result.cover_url })
            // Apply genre tags from metadata if setting is on (default: apply unless explicitly disabled)
            const applyTags = settings?.apply_meta_tags !== 'false'
            if (applyTags && result.genres && result.genres.length > 0) {
              for (const genre of result.genres) {
                handleTagAdded(genre)
              }
            }
          }}
        />
      )}

      {showReader && book && (
        <div className="fixed inset-0 z-50 bg-surface-card flex flex-col">
          {/* Reader */}
          <div className="flex-1 min-h-0">
            <EbookReader book={book} onClose={() => setShowReader(false)} />
          </div>
        </div>
      )}
    </>
  )
}
