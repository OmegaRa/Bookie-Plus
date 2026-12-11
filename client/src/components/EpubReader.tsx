import { useState, useEffect, useRef, useCallback } from 'react'
import { Settings, X, Sun } from 'lucide-react'
import { ReactReader, ReactReaderStyle } from 'react-reader'
import { Book } from '../types'
import { getOfflineFile } from '../offline/db'
import { useOfflineStore } from '../offline/store'
import { useWakeLock } from '../hooks/useWakeLock'

interface EpubReaderProps {
  book: Book
  onClose?: () => void
}

type SpreadMode = 'auto' | 'none' | 'always'

interface TocEntry {
  label: string
  href: string
  spineIndex: number
}

function flattenToc(items: any[], spineItems: any[], acc: TocEntry[] = []): TocEntry[] {
  for (const item of items || []) {
    const baseHref = (item.href || '').split('#')[0]
    const spineIdx = spineItems.findIndex(
      (s: any) => s.href === baseHref || (s.href && baseHref && s.href.endsWith(baseHref)),
    )
    acc.push({
      label: (item.label || '').trim(),
      href: item.href || '',
      spineIndex: spineIdx,
    })
    if (Array.isArray(item.subitems) && item.subitems.length > 0) {
      flattenToc(item.subitems, spineItems, acc)
    }
  }
  return acc
}

function parseSyncedLocation(rawLoc: string | null | undefined, progress: number | undefined): {
  initialCfi: string | null
  syncedHref: string | null
  syncedPct: number | null
} {
  if (rawLoc) {
    const trimmed = rawLoc.trim()
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed)
        const href = typeof parsed?.href === 'string' ? parsed.href : null
        const totalProg = typeof parsed?.locations?.totalProgression === 'number'
          ? parsed.locations.totalProgression
          : typeof progress === 'number' && progress > 0
            ? progress
            : null
        return { initialCfi: null, syncedHref: href, syncedPct: totalProg }
      } catch {
        // Fall through
      }
    }
    if (trimmed.startsWith('epubcfi(')) {
      return { initialCfi: trimmed, syncedHref: null, syncedPct: null }
    }
  }
  if (typeof progress === 'number' && progress > 0) {
    return { initialCfi: null, syncedHref: null, syncedPct: progress }
  }
  return { initialCfi: null, syncedHref: null, syncedPct: null }
}

export default function EpubReader({ book, onClose }: EpubReaderProps) {
  const initialSyncRef = useRef<{ initialCfi: string | null; syncedHref: string | null; syncedPct: number | null } | null>(null)
  if (initialSyncRef.current === null) {
    const offlineRec = useOfflineStore.getState().downloadedBooks[book.id]
    const rawLoc =
      offlineRec?.pendingProgressSync && offlineRec.book.progress_location
        ? offlineRec.book.progress_location
        : book.progress_location || offlineRec?.book.progress_location
    const prog =
      offlineRec?.pendingProgressSync && typeof offlineRec.book.progress === 'number'
        ? offlineRec.book.progress
        : book.progress ?? offlineRec?.book.progress
    initialSyncRef.current = parseSyncedLocation(rawLoc, prog)
  }

  const [location, setLocation] = useState<string | number | null>(initialSyncRef.current.initialCfi)
  const pendingJumpRef = useRef<boolean>(
    Boolean(initialSyncRef.current.syncedHref || (initialSyncRef.current.syncedPct && initialSyncRef.current.syncedPct > 0)),
  )
  const userNavigatedRef = useRef<boolean>(false)
  const [url, setUrl] = useState<ArrayBuffer | string | null>(null)
  const renditionRef = useRef<any>(null)
  const tocEntriesRef = useRef<TocEntry[]>([])
  const spineLengthRef = useRef<number>(0)

  const [showSettings, setShowSettings] = useState(false)
  const [fontSize, setFontSize] = useState<number>(() => {
    const saved = parseInt(localStorage.getItem('bookie-epub-font-size') || '100', 10)
    return isNaN(saved) ? 100 : Math.min(150, Math.max(75, saved))
  })
  const [spreadMode, setSpreadMode] = useState<SpreadMode>(() => {
    const saved = localStorage.getItem('bookie-epub-spread')
    return saved === 'none' || saved === 'always' ? saved : 'auto'
  })
  const [keepScreenOn, setKeepScreenOn] = useState<boolean>(() => {
    return localStorage.getItem('bookie-keep-screen-on') === 'true'
  })
  const [isLight, setIsLight] = useState(document.documentElement.dataset.theme === 'light')
  const [error, setError] = useState<string | null>(null)

  // Progress scrubber state
  const [progress, setProgress] = useState<number>(() => book.progress ?? 0)
  const [currentChapter, setCurrentChapter] = useState<string>('')
  const [locationsReady, setLocationsReady] = useState(false)
  const [scrubValue, setScrubValue] = useState<number | null>(null)

  const wakeLockSupported = useWakeLock(keepScreenOn)

  useEffect(() => {
    const observer = new MutationObserver(() => {
      setIsLight(document.documentElement.dataset.theme === 'light')
    })
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    let isMounted = true
    const fetchBook = async () => {
      try {
        // Load from local IndexedDB first if downloaded for offline reading
        const localBlob = await getOfflineFile(book.id).catch(() => null)
        if (localBlob) {
          const arrayBuffer = await localBlob.arrayBuffer()
          if (isMounted) setUrl(arrayBuffer)
          return
        }

        if (useOfflineStore.getState().isOffline) {
          if (isMounted) setError("This book hasn't been downloaded for offline reading.")
          return
        }

        const res = await fetch(`/api/books/${book.id}/download`, { credentials: 'include' })
        if (!res.ok) throw new Error('Failed to fetch EPUB')
        const blob = await res.blob()
        const arrayBuffer = await blob.arrayBuffer()
        if (isMounted) {
          setUrl(arrayBuffer)
        }
      } catch (e: any) {
        console.error(e)
        if (isMounted) setError(e.message || 'Failed to load EPUB')
      }
    }
    fetchBook()
    return () => { isMounted = false }
  }, [book.id])

  const handleFontSizeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newSize = parseInt(e.target.value, 10)
    setFontSize(newSize)
    localStorage.setItem('bookie-epub-font-size', String(newSize))
    if (renditionRef.current?.themes) {
      renditionRef.current.themes.fontSize(`${newSize}%`)
    }
  }

  const handleSpreadChange = (mode: SpreadMode) => {
    setSpreadMode(mode)
    localStorage.setItem('bookie-epub-spread', mode)
    if (renditionRef.current && typeof renditionRef.current.spread === 'function') {
      renditionRef.current.spread(mode)
    }
  }

  const handleToggleKeepScreenOn = () => {
    setKeepScreenOn(prev => {
      const next = !prev
      localStorage.setItem('bookie-keep-screen-on', String(next))
      return next
    })
  }

  // Update rendition themes whenever theme changes
  useEffect(() => {
    if (renditionRef.current?.themes) {
      const textColor = isLight ? '#1a1a2e' : '#eeeef8'
      renditionRef.current.themes.override('color', textColor, true)
      renditionRef.current.themes.override('background', 'transparent', true)
    }
  }, [isLight])

  const chapterForSpineIndex = useCallback((spineIdx: number): string => {
    const entries = tocEntriesRef.current
    if (!entries.length || spineIdx < 0) return ''
    let best = ''
    for (const entry of entries) {
      if (entry.spineIndex >= 0 && entry.spineIndex <= spineIdx) {
        best = entry.label
      }
    }
    return best
  }, [])

  const chapterForPercentage = useCallback((pct: number): string => {
    const total = spineLengthRef.current
    if (!total) return ''
    const approxSpine = Math.min(total - 1, Math.max(0, Math.floor(pct * total)))
    return chapterForSpineIndex(approxSpine)
  }, [chapterForSpineIndex])

  // Custom styles for ReactReader to match our app theme
  const readerStyles = {
    ...ReactReaderStyle,
    readerArea: {
      ...ReactReaderStyle.readerArea,
      backgroundColor: isLight ? '#ffffff' : '#1e1e2e',
    },
    tocArea: {
      ...ReactReaderStyle.tocArea,
      backgroundColor: isLight ? '#ffffff' : '#1e1e2e',
      color: isLight ? '#1a1a2e' : '#eeeef8',
    },
    tocButtonExpanded: {
      ...ReactReaderStyle.tocButtonExpanded,
      backgroundColor: isLight ? '#f4f4f5' : '#2a2a3c',
    },
    tocButtonBar: {
      ...ReactReaderStyle.tocButtonBar,
      background: isLight ? '#1a1a2e' : '#eeeef8',
    },
    titleArea: {
      ...ReactReaderStyle.titleArea,
      color: isLight ? '#1a1a2e' : '#eeeef8',
    },
    arrow: {
      ...ReactReaderStyle.arrow,
      color: isLight ? '#1a1a2e' : '#eeeef8',
    },
  }

  const handleLocationChanged = (epubcfi: string) => {
    setLocation(epubcfi)
    // Skip saving only the single initial cover/start location before our synced jump completes
    if (pendingJumpRef.current && !userNavigatedRef.current) return

    if (renditionRef.current?.book) {
      const bookObj = renditionRef.current.book
      let nextProgress = 0
      const currentLocation = renditionRef.current.currentLocation?.()
      const spineIdx = currentLocation?.start?.index ?? -1

      if (bookObj.locations && bookObj.locations.length > 0 && typeof bookObj.locations.percentageFromCfi === 'function') {
        const percentage = bookObj.locations.percentageFromCfi(epubcfi)
        nextProgress = isNaN(percentage) || percentage < 0 ? 0 : parseFloat(percentage.toFixed(4))
      } else if (bookObj.spine && bookObj.spine.length > 0 && spineIdx >= 0) {
        nextProgress = parseFloat((spineIdx / Math.max(1, bookObj.spine.length - 1)).toFixed(4))
      }

      setProgress(nextProgress)
      const chTitle = spineIdx >= 0 ? chapterForSpineIndex(spineIdx) : ''
      if (spineIdx >= 0) {
        setCurrentChapter(chTitle)
      }

      let chProgress: number | undefined = undefined
      const displayed = currentLocation?.start?.displayed
      if (displayed && typeof displayed.page === 'number' && typeof displayed.total === 'number' && displayed.total > 0) {
        chProgress = Math.max(0, Math.min(1, (displayed.page - 1) / displayed.total))
      }

      useOfflineStore.getState().saveProgress(book.id, {
        progress: nextProgress,
        progress_location: epubcfi,
        read_status: nextProgress >= 0.99 ? 'finished' : 'reading',
        chapter_title: chTitle || undefined,
        chapter_progress: chProgress,
      }).catch(err => console.error('Failed to save EPUB progress:', err))
    }
  }

  const commitScrub = (pct: number) => {
    setScrubValue(null)
    userNavigatedRef.current = true
    pendingJumpRef.current = false
    const rendition = renditionRef.current
    if (!rendition?.book) return
    const clamped = Math.min(0.9999, Math.max(0, pct))
    const bookObj = rendition.book
    if (locationsReady && bookObj.locations && typeof bookObj.locations.cfiFromPercentage === 'function') {
      const cfi = bookObj.locations.cfiFromPercentage(clamped)
      if (cfi) {
        rendition.display(cfi)
        return
      }
    }
    const spine = bookObj.spine
    if (spine && Array.isArray(spine.spineItems) && spine.spineItems.length > 0) {
      const idx = Math.min(spine.spineItems.length - 1, Math.floor(clamped * spine.spineItems.length))
      const item = spine.get(idx)
      if (item?.href) rendition.display(item.href)
    }
  }

  const displayPct = scrubValue !== null ? scrubValue : progress
  const previewChapter = scrubValue !== null ? chapterForPercentage(scrubValue) : currentChapter

  return (
    <div className="flex flex-col h-full bg-surface-card rounded-lg overflow-hidden border border-line relative">
      {/* Settings Panel */}
      {showSettings && (
        <div className="px-4 py-3 border-b border-line bg-surface space-y-3 z-30 absolute top-12 right-0 left-0 shadow-lg">
          {/* Font size */}
          <div className="flex items-center gap-3">
            <label className="text-xs font-medium text-ink whitespace-nowrap w-24">
              Font Size
            </label>
            <input
              type="range"
              min="75"
              max="150"
              step="5"
              value={fontSize}
              onChange={handleFontSizeChange}
              className="flex-1 h-2 bg-line rounded accent-accent"
            />
            <span className="text-xs text-ink-muted w-10 text-right font-mono">{fontSize}%</span>
          </div>

          {/* Page Columns (Spread mode) */}
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-medium text-ink whitespace-nowrap">Page Columns</span>
            <div className="inline-flex rounded-lg border border-line bg-surface-raised overflow-hidden text-xs">
              {(
                [
                  { id: 'auto', label: 'Auto' },
                  { id: 'none', label: 'Single' },
                  { id: 'always', label: 'Two-Page' },
                ] as { id: SpreadMode; label: string }[]
              ).map((opt, idx) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleSpreadChange(opt.id)}
                  className={[
                    'px-2.5 py-1 transition-colors',
                    idx > 0 ? 'border-l border-line' : '',
                    spreadMode === opt.id
                      ? 'bg-accent text-white font-medium'
                      : 'text-ink-muted hover:text-ink',
                  ].join(' ')}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Keep Screen On (Wake Lock) */}
          {wakeLockSupported && (
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-ink flex items-center gap-1.5">
                <Sun size={13} className="text-ink-muted" />
                Keep Screen On
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={keepScreenOn}
                onClick={handleToggleKeepScreenOn}
                className={[
                  'relative inline-flex h-5 w-9 items-center rounded-full transition-colors',
                  keepScreenOn ? 'bg-accent' : 'bg-surface-high border border-line',
                ].join(' ')}
              >
                <span
                  className={[
                    'inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform',
                    keepScreenOn ? 'translate-x-4' : 'translate-x-1',
                  ].join(' ')}
                />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Custom Header Overlay for Settings and Close button */}
      <div className="flex items-center justify-end gap-2 p-3 z-20 absolute top-0 right-0 pointer-events-none h-12 w-1/3">
        <div className="flex items-center gap-2 shrink-0 pointer-events-auto bg-surface-card/80 backdrop-blur rounded p-1">
          <button
            type="button"
            onClick={() => setShowSettings(!showSettings)}
            className={`p-1 rounded transition-colors ${showSettings ? 'bg-accent text-white' : 'hover:bg-surface-high text-ink-muted hover:text-ink'}`}
            title="Reading settings"
          >
            <Settings size={18} />
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-1 hover:bg-surface-high rounded transition-colors text-ink-muted hover:text-ink"
              title="Close reader"
            >
              <X size={18} />
            </button>
          )}
        </div>
      </div>

      {/* Reader Viewport */}
      <div className="flex-1 relative min-h-0">
        {error ? (
          <div className="absolute inset-0 flex items-center justify-center text-red-500 z-10 px-6 text-center text-sm">
            Error: {error}
          </div>
        ) : url ? (
          <ReactReader
            url={url}
            title={book.title || book.filename}
            location={location}
            locationChanged={handleLocationChanged}
            readerStyles={readerStyles}
            getRendition={(rendition) => {
              renditionRef.current = rendition
              const textColor = isLight ? '#1a1a2e' : '#eeeef8'
              rendition.themes.override('color', textColor, true)
              rendition.themes.override('background', 'transparent', true)
              rendition.themes.fontSize(`${fontSize}%`)
              if (typeof rendition.spread === 'function') {
                rendition.spread(spreadMode)
              }

              rendition.book.ready.then(() => {
                // epub.js skips linear="no" spine items (such as Pottermore cover pages)
                // and gives them empty next()/prev() handlers. Mark them linear and wire
                // next()/prev() so users can flip smoothly to and from the cover page.
                const spine: any = rendition.book.spine
                if (spine && Array.isArray(spine.spineItems)) {
                  spineLengthRef.current = spine.spineItems.length
                  for (const item of spine.spineItems) {
                    if (!item.linear) {
                      item.linear = true
                      item.next = () => {
                        for (let i = item.index + 1; i < spine.spineItems.length; i++) {
                          const cand = spine.get(i)
                          if (cand && cand.linear) return cand
                        }
                        return spine.get(item.index + 1)
                      }
                      item.prev = () => {
                        for (let i = item.index - 1; i >= 0; i--) {
                          const cand = spine.get(i)
                          if (cand && cand.linear) return cand
                        }
                        return spine.get(item.index - 1)
                      }
                    }
                  }

                  // Index TOC for live chapter preview in scrubber
                  rendition.book.loaded.navigation
                    .then((nav: any) => {
                      tocEntriesRef.current = flattenToc(nav?.toc || [], spine.spineItems)
                    })
                    .catch(() => {})
                }

                // Apply initial synced jump from linked audiobook if present
                const initSync = initialSyncRef.current
                if (pendingJumpRef.current && initSync?.syncedHref) {
                  const targetHref = initSync.syncedHref
                  const matchedSpine = spine?.spineItems?.find(
                    (s: any) => s.href === targetHref || targetHref.endsWith(s.href) || s.href.endsWith(targetHref),
                  )
                  if (matchedSpine?.href) {
                    rendition.display(matchedSpine.href)
                      .catch(() => {})
                      .finally(() => {
                        pendingJumpRef.current = false
                      })
                  } else {
                    pendingJumpRef.current = false
                  }
                } else if (pendingJumpRef.current && initSync?.syncedPct && initSync.syncedPct > 0 && spine?.spineItems?.length > 0) {
                  // Jump immediately by spine index so we don't wait for slow locations.generate()
                  const approxIdx = Math.min(spine.spineItems.length - 1, Math.floor(initSync.syncedPct * spine.spineItems.length))
                  const approxItem = spine.get(approxIdx)
                  if (approxItem?.href) {
                    rendition.display(approxItem.href)
                      .catch(() => {})
                      .finally(() => {
                        pendingJumpRef.current = false
                      })
                  } else {
                    pendingJumpRef.current = false
                  }
                } else {
                  pendingJumpRef.current = false
                }

                // Safety fallback: never block saving for more than 1.5s
                window.setTimeout(() => {
                  pendingJumpRef.current = false
                }, 1500)

                // Mark any explicit user relocation as user-driven
                rendition.on('relocated', () => {
                  if (!pendingJumpRef.current) {
                    userNavigatedRef.current = true
                  }
                })

                rendition.book.locations
                  .generate(1600)
                  .then(() => {
                    setLocationsReady(true)
                  })
                  .catch((e: any) => {
                    console.error('Failed to generate locations:', e)
                  })
              })
            }}
          />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center bg-surface-card/50 z-10">
            <div className="animate-spin">
              <div className="w-8 h-8 border-2 border-accent border-t-transparent rounded-full" />
            </div>
          </div>
        )}
      </div>

      {/* Interactive Progress Scrubber Footer */}
      {url && !error && (
        <div className="relative shrink-0 px-4 py-2 border-t border-line bg-surface-raised flex items-center gap-3">
          {/* Floating preview bubble while dragging */}
          {scrubValue !== null && (
            <div className="absolute -top-11 left-1/2 -translate-x-1/2 z-30 px-3 py-1.5 rounded-full bg-surface-card border border-line shadow-lg text-xs text-ink flex items-center gap-2 max-w-[85vw] pointer-events-none">
              {previewChapter && (
                <span className="truncate font-medium max-w-[200px] sm:max-w-[300px]">{previewChapter}</span>
              )}
              <span className="font-mono text-accent font-semibold shrink-0">
                {Math.round(scrubValue * 100)}%
              </span>
            </div>
          )}

          <span className="text-[11px] text-ink-muted truncate max-w-[120px] sm:max-w-[220px] hidden xs:inline sm:inline">
            {currentChapter || book.title || 'Reading'}
          </span>

          <input
            type="range"
            min="0"
            max="1000"
            value={Math.round(displayPct * 1000)}
            onChange={(e) => setScrubValue(parseInt(e.target.value, 10) / 1000)}
            onMouseUp={(e) => commitScrub(parseInt((e.target as HTMLInputElement).value, 10) / 1000)}
            onTouchEnd={(e) => commitScrub(parseInt((e.target as HTMLInputElement).value, 10) / 1000)}
            onKeyUp={(e) => {
              if (scrubValue !== null) commitScrub(scrubValue)
            }}
            aria-label="Book reading progress"
            className="flex-1 h-1.5 bg-surface-high rounded-lg appearance-none cursor-pointer accent-accent"
          />

          <span className="text-xs font-mono text-ink-muted w-10 text-right shrink-0">
            {Math.round(displayPct * 100)}%
          </span>
        </div>
      )}
    </div>
  )
}
