import { useState, useEffect, useRef } from 'react'
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut, X, Sun, Rows, Square } from 'lucide-react'
import * as pdfjsLib from 'pdfjs-dist'
import { Book } from '../types'
import { getOfflineFile } from '../offline/db'
import { useOfflineStore } from '../offline/store'
import { useWakeLock } from '../hooks/useWakeLock'
// @ts-ignore
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

interface PdfReaderProps {
  book: Book
  onClose?: () => void
}

type PdfScrollMode = 'single' | 'vertical'

// Set up the worker locally
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker

/**
 * Lazily renders a single PDF page canvas when scrolled near the viewport.
 */
function LazyPdfPage({
  pdf,
  pageNumber,
  scale,
  onVisible,
}: {
  pdf: pdfjsLib.PDFDocumentProxy
  pageNumber: number
  scale: number
  onVisible: (pageNum: number) => void
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [shouldRender, setShouldRender] = useState(false)
  const [dimensions, setDimensions] = useState<{ width: number; height: number } | null>(null)

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setShouldRender(true)
            if (entry.intersectionRatio >= 0.35) {
              onVisible(pageNumber)
            }
          }
        }
      },
      { rootMargin: '600px 0px', threshold: [0, 0.35, 0.6] },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [pageNumber, onVisible])

  useEffect(() => {
    if (!shouldRender || !canvasRef.current) return
    let cancelled = false
    let renderTask: any = null

    const render = async () => {
      try {
        const page = await pdf.getPage(pageNumber)
        if (cancelled) return
        const viewport = page.getViewport({ scale })
        setDimensions({ width: viewport.width, height: viewport.height })
        const canvas = canvasRef.current
        if (!canvas) return
        const context = canvas.getContext('2d')
        if (!context) return
        canvas.width = viewport.width
        canvas.height = viewport.height
        renderTask = page.render({ canvasContext: context, viewport })
        await renderTask.promise
      } catch {
        // Ignore cancelled render tasks
      }
    }

    render()
    return () => {
      cancelled = true
      if (renderTask && typeof renderTask.cancel === 'function') {
        renderTask.cancel()
      }
    }
  }, [pdf, pageNumber, scale, shouldRender])

  return (
    <div
      ref={containerRef}
      data-pdf-page={pageNumber}
      className="flex justify-center"
      style={{ minHeight: dimensions ? undefined : Math.round(700 * scale) }}
    >
      <canvas
        ref={canvasRef}
        className="shadow-lg rounded border border-line/30 bg-white max-w-full h-auto"
      />
    </div>
  )
}

export default function PdfReader({ book, onClose }: PdfReaderProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const [pdf, setPdf] = useState<pdfjsLib.PDFDocumentProxy | null>(null)
  const [currentPage, setCurrentPage] = useState(1)
  const [totalPages, setTotalPages] = useState(0)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [scale, setScale] = useState(1.5)
  const [scrollMode, setScrollMode] = useState<PdfScrollMode>(() => {
    return localStorage.getItem('bookie-pdf-scroll-mode') === 'vertical' ? 'vertical' : 'single'
  })
  const [keepScreenOn, setKeepScreenOn] = useState<boolean>(() => {
    return localStorage.getItem('bookie-keep-screen-on') === 'true'
  })
  const [scrubPage, setScrubPage] = useState<number | null>(null)

  const wakeLockSupported = useWakeLock(keepScreenOn)

  useEffect(() => {
    let isMounted = true
    let loadedDoc: pdfjsLib.PDFDocumentProxy | null = null

    const loadPdf = async () => {
      try {
        setError(null)
        setIsLoading(true)

        const localBlob = await getOfflineFile(book.id).catch(() => null)
        let pdfDoc: pdfjsLib.PDFDocumentProxy

        if (localBlob) {
          const buffer = await localBlob.arrayBuffer()
          pdfDoc = await pdfjsLib.getDocument({ data: new Uint8Array(buffer) }).promise
        } else if (useOfflineStore.getState().isOffline) {
          if (isMounted) {
            setError("This book hasn't been downloaded for offline reading.")
            setIsLoading(false)
          }
          return
        } else {
          pdfDoc = await pdfjsLib.getDocument({
            url: `/api/books/${book.id}/download`,
            withCredentials: true,
          }).promise
        }

        if (!isMounted) {
          pdfDoc.destroy().catch(() => {})
          return
        }

        loadedDoc = pdfDoc
        setPdf(pdfDoc)
        setTotalPages(pdfDoc.numPages)

        const offlineRec = useOfflineStore.getState().downloadedBooks[book.id]
        const rawLoc =
          offlineRec?.pendingProgressSync && offlineRec.book.progress_location
            ? offlineRec.book.progress_location
            : book.progress_location || offlineRec?.book.progress_location
        const startPage = rawLoc ? parseInt(rawLoc, 10) : 1
        setCurrentPage(Math.min(pdfDoc.numPages, Math.max(1, isNaN(startPage) ? 1 : startPage)))
        setIsLoading(false)
      } catch (err: any) {
        console.error('Failed to load PDF:', err)
        if (isMounted) {
          setError(err?.message || 'Failed to load PDF')
          setIsLoading(false)
        }
      }
    }

    loadPdf()
    return () => {
      isMounted = false
      if (loadedDoc) {
        loadedDoc.destroy().catch(() => {})
      }
    }
  }, [book.id])

  // Save reading progress
  useEffect(() => {
    if (isLoading || error || !totalPages || !currentPage) return
    const progress = totalPages > 0 ? parseFloat((currentPage / totalPages).toFixed(4)) : 0.0
    useOfflineStore.getState().saveProgress(book.id, {
      progress,
      progress_location: String(currentPage),
      read_status: currentPage === totalPages ? 'finished' : 'reading',
    }).catch(err => console.error('Failed to save PDF progress:', err))
  }, [currentPage, totalPages, isLoading, error, book.id])

  // Single-page canvas rendering
  useEffect(() => {
    if (scrollMode !== 'single' || !pdf || !canvasRef.current) return

    let cancelled = false
    let renderTask: any = null

    const renderPage = async () => {
      try {
        const page = await pdf.getPage(currentPage)
        if (cancelled) return
        const viewport = page.getViewport({ scale })
        const canvas = canvasRef.current
        if (!canvas) return
        const context = canvas.getContext('2d')!

        canvas.width = viewport.width
        canvas.height = viewport.height

        renderTask = page.render({ canvasContext: context, viewport })
        await renderTask.promise
      } catch {
        // Ignore cancelled renders
      }
    }

    renderPage()
    return () => {
      cancelled = true
      if (renderTask && typeof renderTask.cancel === 'function') {
        renderTask.cancel()
      }
    }
  }, [pdf, currentPage, scale, scrollMode])

  const jumpToPage = (target: number) => {
    const clamped = Math.max(1, Math.min(totalPages, target))
    setCurrentPage(clamped)
    if (scrollMode === 'vertical' && scrollContainerRef.current) {
      const el = scrollContainerRef.current.querySelector(`[data-pdf-page="${clamped}"]`)
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }

  const handleToggleScrollMode = () => {
    setScrollMode(prev => {
      const next: PdfScrollMode = prev === 'single' ? 'vertical' : 'single'
      localStorage.setItem('bookie-pdf-scroll-mode', next)
      return next
    })
  }

  const handleToggleKeepScreenOn = () => {
    setKeepScreenOn(prev => {
      const next = !prev
      localStorage.setItem('bookie-keep-screen-on', String(next))
      return next
    })
  }

  const handlePrevious = () => jumpToPage(currentPage - 1)
  const handleNext = () => jumpToPage(currentPage + 1)
  const handleZoomIn = () => setScale(s => Math.min(s + 0.2, 3))
  const handleZoomOut = () => setScale(s => Math.max(s - 0.2, 0.5))

  const displayPage = scrubPage ?? currentPage
  const displayPct = totalPages > 0 ? Math.round((displayPage / totalPages) * 100) : 0

  return (
    <div className="flex flex-col h-full bg-surface-card rounded-lg overflow-hidden border border-line">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 p-3 border-b border-line bg-surface-raised">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-ink truncate">
            {book.title || book.filename}
          </h3>
          <p className="text-xs text-ink-muted">
            Page {currentPage} of {totalPages}
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleToggleScrollMode}
            className={[
              'inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium border transition-colors',
              scrollMode === 'vertical'
                ? 'border-accent/40 bg-accent/15 text-accent'
                : 'border-line bg-surface-high text-ink-muted hover:text-ink',
            ].join(' ')}
            title={scrollMode === 'vertical' ? 'Switch to single-page mode' : 'Switch to continuous vertical scroll'}
          >
            {scrollMode === 'vertical' ? <Rows size={13} /> : <Square size={13} />}
            <span className="hidden sm:inline">{scrollMode === 'vertical' ? 'Scroll' : 'Single'}</span>
          </button>

          {wakeLockSupported && (
            <button
              type="button"
              onClick={handleToggleKeepScreenOn}
              className={[
                'p-1.5 rounded border transition-colors',
                keepScreenOn
                  ? 'border-accent/40 bg-accent/15 text-accent'
                  : 'border-line bg-surface-high text-ink-muted hover:text-ink',
              ].join(' ')}
              title={keepScreenOn ? 'Keep Screen On: enabled' : 'Keep Screen On: disabled'}
              aria-label="Toggle keep screen on"
            >
              <Sun size={15} />
            </button>
          )}

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 hover:bg-surface-high rounded transition-colors text-ink-muted hover:text-ink"
              title="Close reader"
            >
              <X size={18} />
            </button>
          )}
        </div>
      </div>

      {/* Reader Container */}
      <div
        ref={scrollContainerRef}
        className={
          scrollMode === 'vertical'
            ? 'flex-1 overflow-auto bg-surface p-4 space-y-4'
            : 'flex-1 overflow-auto flex items-center justify-center bg-surface p-2'
        }
      >
        {isLoading && (
          <div className="flex items-center justify-center h-full">
            <div className="animate-spin">
              <div className="w-8 h-8 border-2 border-accent border-t-transparent rounded-full" />
            </div>
          </div>
        )}
        {!isLoading && error && (
          <div className="text-center px-6 text-sm text-danger">
            {error}
          </div>
        )}
        {!isLoading && !error && pdf && scrollMode === 'single' && (
          <canvas
            ref={canvasRef}
            className="shadow-lg rounded border border-line/30"
            style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
          />
        )}
        {!isLoading && !error && pdf && scrollMode === 'vertical' && (
          <>
            {Array.from({ length: totalPages }, (_, idx) => idx + 1).map(pageNum => (
              <LazyPdfPage
                key={pageNum}
                pdf={pdf}
                pageNumber={pageNum}
                scale={scale}
                onVisible={setCurrentPage}
              />
            ))}
          </>
        )}
      </div>

      {/* Interactive Progress Scrubber + Navigation Footer */}
      <div className="relative flex flex-col gap-2 px-4 py-2.5 border-t border-line bg-surface-raised">
        {scrubPage !== null && totalPages > 0 && (
          <div className="absolute -top-10 left-1/2 -translate-x-1/2 z-30 px-3 py-1 rounded-full bg-surface-card border border-line shadow-lg text-xs text-ink font-medium pointer-events-none">
            Page {scrubPage} of {totalPages} <span className="text-accent font-mono ml-1">({displayPct}%)</span>
          </div>
        )}

        {totalPages > 1 && (
          <div className="flex items-center gap-3">
            <input
              type="range"
              min="1"
              max={totalPages}
              value={displayPage}
              onChange={(e) => setScrubPage(parseInt(e.target.value, 10))}
              onMouseUp={(e) => {
                const target = parseInt((e.target as HTMLInputElement).value, 10)
                setScrubPage(null)
                jumpToPage(target)
              }}
              onTouchEnd={(e) => {
                const target = parseInt((e.target as HTMLInputElement).value, 10)
                setScrubPage(null)
                jumpToPage(target)
              }}
              aria-label="PDF page scrubber"
              className="flex-1 h-1.5 bg-surface-high rounded-lg appearance-none cursor-pointer accent-accent"
            />
            <span className="text-xs font-mono text-ink-muted w-10 text-right shrink-0">
              {displayPct}%
            </span>
          </div>
        )}

        <div className="flex items-center justify-center gap-2">
          <button
            type="button"
            onClick={handleZoomOut}
            disabled={isLoading || scale <= 0.5}
            className="p-1.5 hover:bg-surface-high disabled:text-ink-muted disabled:opacity-50 transition-colors text-ink rounded"
            title="Zoom out"
          >
            <ZoomOut size={17} />
          </button>

          <button
            type="button"
            onClick={handlePrevious}
            disabled={isLoading || currentPage <= 1}
            className="p-1.5 hover:bg-surface-high disabled:text-ink-muted disabled:opacity-50 transition-colors text-ink rounded"
            title="Previous page"
          >
            <ChevronLeft size={19} />
          </button>

          <div className="flex items-center gap-1.5">
            <input
              type="number"
              min="1"
              max={totalPages}
              value={currentPage}
              onChange={e => jumpToPage(parseInt(e.target.value, 10) || 1)}
              className="w-12 px-2 py-1 text-xs rounded bg-surface-high border border-line text-ink text-center"
            />
            <span className="text-xs text-ink-muted">/ {totalPages}</span>
          </div>

          <button
            type="button"
            onClick={handleNext}
            disabled={isLoading || currentPage >= totalPages}
            className="p-1.5 hover:bg-surface-high disabled:text-ink-muted disabled:opacity-50 transition-colors text-ink rounded"
            title="Next page"
          >
            <ChevronRight size={19} />
          </button>

          <button
            type="button"
            onClick={handleZoomIn}
            disabled={isLoading || scale >= 3}
            className="p-1.5 hover:bg-surface-high disabled:text-ink-muted disabled:opacity-50 transition-colors text-ink rounded"
            title="Zoom in"
          >
            <ZoomIn size={17} />
          </button>
        </div>
      </div>
    </div>
  )
}
