import { useState, useRef, useEffect, useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  SkipBack,
  SkipForward,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Moon,
  X,
  Headphones,
} from 'lucide-react'
import { Book } from '../types'
import { useAudioStore } from '../audio/store'
import { getOfflineFile } from '../offline/db'
import { useBookCoverUrl } from '../offline/covers'
import { useOfflineStore } from '../offline/store'

interface AudiobookMetadata {
  title: string
  author?: string
  narrator?: string
  duration?: number
  format?: string
  chapters?: Chapter[]
}

interface Chapter {
  title: string
  start_time?: number
}

type SleepTimerMode =
  | { type: 'off' }
  | { type: 'timed'; endsAt: number }
  | { type: 'end_of_chapter'; chapterIndex: number }

const SLEEP_MINUTES_OPTIONS = [15, 30, 45, 60]
const SPEED_OPTIONS = [0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0, 2.5]

function formatTime(seconds: number) {
  if (!seconds || isNaN(seconds) || seconds < 0) return '0:00'
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const secs = Math.floor(seconds % 60)
  if (hours > 0) {
    return `${hours}:${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`
  }
  return `${minutes}:${secs.toString().padStart(2, '0')}`
}

function ActiveAudioSession({
  book,
  minimized,
  onMinimize,
  onExpand,
  onClose,
}: {
  book: Book
  minimized: boolean
  onMinimize: () => void
  onExpand: () => void
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const audioRef = useRef<HTMLAudioElement>(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState<number>(() => {
    const offlineRec = useOfflineStore.getState().downloadedBooks[book.id]
    const rawLoc =
      offlineRec?.pendingProgressSync && offlineRec.book.progress_location
        ? offlineRec.book.progress_location
        : book.progress_location || offlineRec?.book.progress_location
    if (rawLoc) {
      const secs = parseFloat(rawLoc)
      if (!isNaN(secs) && secs > 0) return secs
    }
    if (book.progress && book.duration) return book.progress * book.duration
    return 0
  })
  const [duration, setDuration] = useState<number>(() => book.duration || 0)
  const [volume, setVolume] = useState(1)
  const [isMuted, setIsMuted] = useState(false)
  const [metadata, setMetadata] = useState<AudiobookMetadata | null>(() => {
    const offlineMeta = useOfflineStore.getState().downloadedBooks[book.id]?.audiobookMeta
    if (offlineMeta) {
      return {
        title: offlineMeta.title || book.title || book.filename,
        author: offlineMeta.author,
        narrator: offlineMeta.narrator,
        duration: offlineMeta.duration,
        format: offlineMeta.format,
        chapters: offlineMeta.chapters,
      }
    }
    return null
  })
  const [audioSrc, setAudioSrc] = useState<string | null>(null)
  const [audioError, setAudioError] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [showChapters, setShowChapters] = useState(false)
  const [playbackSpeed, setPlaybackSpeed] = useState(1.0)
  const [showSpeedMenu, setShowSpeedMenu] = useState(false)
  const [showSleepMenu, setShowSleepMenu] = useState(false)
  const [sleepTimer, setSleepTimer] = useState<SleepTimerMode>({ type: 'off' })
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number>(0)
  const [imgError, setImgError] = useState(false)

  const coverUrl = useBookCoverUrl(book, imgError)

  const lastSavedTimeRef = useRef<number>(currentTime)
  const hasInteractedRef = useRef<boolean>(false)
  const stateRef = useRef({ currentTime, duration, id: book.id, isPlaying })

  useEffect(() => {
    stateRef.current = { currentTime, duration, id: book.id, isPlaying }
  }, [currentTime, duration, book.id, isPlaying])

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackSpeed
    }
  }, [playbackSpeed])

  const persistProgress = useCallback((time: number, dur: number, id: number) => {
    if (!dur || time <= 0) return
    const progress = parseFloat((time / dur).toFixed(4))
    lastSavedTimeRef.current = time
    useOfflineStore
      .getState()
      .saveProgress(id, {
        progress: Math.min(1, Math.max(0, progress)),
        progress_location: String(time),
        read_status: progress >= 0.99 ? 'finished' : 'reading',
      })
      .then(() => {
        if (!useOfflineStore.getState().isOffline) {
          queryClient.invalidateQueries({ queryKey: ['books'] })
          queryClient.invalidateQueries({ queryKey: ['in-progress'] })
        }
      })
      .catch(err => console.error('Failed to save audio progress:', err))
  }, [queryClient])

  // Periodic progress saving effect
  useEffect(() => {
    if (isLoading || !duration) return

    if (!isPlaying) {
      if (Math.abs(currentTime - lastSavedTimeRef.current) > 1) {
        persistProgress(currentTime, duration, book.id)
      }
      return
    }

    const interval = setInterval(() => {
      const { currentTime: currTime, duration: dur, id } = stateRef.current
      if (Math.abs(currTime - lastSavedTimeRef.current) >= 5) {
        persistProgress(currTime, dur, id)
      }
    }, 5000)

    return () => clearInterval(interval)
  }, [isPlaying, duration, isLoading, book.id, currentTime, persistProgress])

  // Save progress on unmount (only if user actually played or seeked)
  useEffect(() => {
    return () => {
      if (!hasInteractedRef.current) return
      const { currentTime: currTime, duration: dur, id } = stateRef.current
      if (dur && currTime > 0 && Math.abs(currTime - lastSavedTimeRef.current) > 1) {
        persistProgress(currTime, dur, id)
      }
    }
  }, [persistProgress])

  // Current chapter index
  const currentChapterIndex = metadata?.chapters
    ? metadata.chapters.findIndex((ch, idx) => {
        const nextCh = metadata.chapters?.[idx + 1]
        const start = ch.start_time ?? 0
        const end = nextCh ? (nextCh.start_time ?? Infinity) : Infinity
        return currentTime >= start && currentTime < end
      })
    : -1

  // Resolve audio source (offline IndexedDB first, then server stream)
  useEffect(() => {
    let active = true
    let createdObjectUrl: string | null = null

    const resolveAudioSource = async () => {
      setAudioError(null)
      setIsLoading(true)
      try {
        const localBlob = await getOfflineFile(book.id).catch(() => null)
        if (!active) return
        if (localBlob) {
          createdObjectUrl = URL.createObjectURL(localBlob)
          setAudioSrc(createdObjectUrl)
          return
        }
        if (useOfflineStore.getState().isOffline) {
          setAudioError("This audiobook hasn't been downloaded for offline listening.")
          setIsLoading(false)
          return
        }
        setAudioSrc(`/api/audiobooks/${book.id}/stream`)
      } catch (err: any) {
        if (active) {
          setAudioError(err?.message || 'Failed to load audiobook')
          setIsLoading(false)
        }
      }
    }

    resolveAudioSource()
    return () => {
      active = false
      if (createdObjectUrl) URL.revokeObjectURL(createdObjectUrl)
    }
  }, [book.id])

  // Fetch fresh audiobook metadata when online
  useEffect(() => {
    if (useOfflineStore.getState().isOffline) return
    const fetchMetadata = async () => {
      try {
        const response = await fetch(`/api/audiobooks/${book.id}/metadata`, { credentials: 'include' })
        if (response.ok) {
          const data = await response.json()
          setMetadata(data)
        }
      } catch (error) {
        console.error('Failed to fetch audiobook metadata:', error)
      }
    }
    fetchMetadata()
  }, [book.id])

  // Sleep timer: timed countdown
  useEffect(() => {
    if (sleepTimer.type !== 'timed') {
      setSleepRemainingSec(0)
      return
    }
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((sleepTimer.endsAt - Date.now()) / 1000))
      setSleepRemainingSec(remaining)
      if (remaining <= 0) {
        if (audioRef.current && !audioRef.current.paused) {
          audioRef.current.pause()
        }
        setSleepTimer({ type: 'off' })
      }
    }
    tick()
    const id = window.setInterval(tick, 1000)
    return () => window.clearInterval(id)
  }, [sleepTimer])

  // Sleep timer: end of chapter
  useEffect(() => {
    if (sleepTimer.type !== 'end_of_chapter') return
    if (currentChapterIndex !== -1 && currentChapterIndex > sleepTimer.chapterIndex) {
      if (audioRef.current && !audioRef.current.paused) {
        audioRef.current.pause()
      }
      setSleepTimer({ type: 'off' })
    }
  }, [sleepTimer, currentChapterIndex])

  const handlePlayPause = useCallback(() => {
    if (!audioRef.current) return
    setAudioError(null)
    hasInteractedRef.current = true
    if (audioRef.current.paused) {
      audioRef.current.play().catch(err => {
        if (err?.name !== 'AbortError') {
          console.error('Audio play failed:', err)
          setAudioError(err?.message || 'Unable to start audio playback.')
        }
      })
    } else {
      audioRef.current.pause()
    }
  }, [])

  const handleSkip = useCallback((seconds: number) => {
    if (!audioRef.current) return
    hasInteractedRef.current = true
    const dur = audioRef.current.duration || duration
    const next = Math.max(0, Math.min(dur || Infinity, audioRef.current.currentTime + seconds))
    audioRef.current.currentTime = next
    setCurrentTime(next)
  }, [duration])

  const handleSkipToTime = useCallback((time: number) => {
    if (!audioRef.current) return
    hasInteractedRef.current = true
    audioRef.current.currentTime = time
    setCurrentTime(time)
  }, [])

  // Browser MediaSession API (lock-screen, notification, Bluetooth/headset controls)
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return
    const ms = navigator.mediaSession
    try {
      ms.metadata = new MediaMetadata({
        title: metadata?.title || book.title || book.filename,
        artist: metadata?.author || metadata?.narrator || book.author || 'Bookie+',
        album: book.series || 'Bookie+',
        artwork: coverUrl ? [{ src: coverUrl, sizes: '512x512' }] : [],
      })
    } catch {
      // Ignore unsupported MediaMetadata environments
    }

    const chapters = metadata?.chapters ?? []
    ms.setActionHandler('play', () => audioRef.current?.play().catch(() => {}))
    ms.setActionHandler('pause', () => audioRef.current?.pause())
    ms.setActionHandler('seekbackward', (details) => handleSkip(-(details.seekOffset || 15)))
    ms.setActionHandler('seekforward', (details) => handleSkip(details.seekOffset || 15))
    ms.setActionHandler('seekto', (details) => {
      if (details.seekTime != null && audioRef.current) {
        audioRef.current.currentTime = details.seekTime
        setCurrentTime(details.seekTime)
      }
    })
    ms.setActionHandler('previoustrack', chapters.length > 0 ? () => {
      const targetIdx = Math.max(0, currentChapterIndex - 1)
      const start = chapters[targetIdx]?.start_time
      if (start != null) handleSkipToTime(start)
    } : null)
    ms.setActionHandler('nexttrack', chapters.length > 0 ? () => {
      const targetIdx = Math.min(chapters.length - 1, currentChapterIndex + 1)
      const start = chapters[targetIdx]?.start_time
      if (start != null) handleSkipToTime(start)
    } : null)

    return () => {
      try {
        ms.setActionHandler('play', null)
        ms.setActionHandler('pause', null)
        ms.setActionHandler('seekbackward', null)
        ms.setActionHandler('seekforward', null)
        ms.setActionHandler('seekto', null)
        ms.setActionHandler('previoustrack', null)
        ms.setActionHandler('nexttrack', null)
      } catch {
        // Ignore cleanup errors
      }
    }
  }, [book, metadata, coverUrl, currentChapterIndex, handleSkip, handleSkipToTime])

  // Sync MediaSession playback state & position
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return
    const ms = navigator.mediaSession
    ms.playbackState = isPlaying ? 'playing' : 'paused'
    if (duration > 0 && typeof ms.setPositionState === 'function') {
      try {
        ms.setPositionState({
          duration,
          playbackRate: playbackSpeed,
          position: Math.min(duration, Math.max(0, currentTime)),
        })
      } catch {
        // Ignore invalid position states during initial load
      }
    }
  }, [isPlaying, duration, currentTime, playbackSpeed])

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newVolume = parseFloat(e.target.value)
    setVolume(newVolume)
    if (audioRef.current) audioRef.current.volume = newVolume
    if (newVolume > 0 && isMuted) setIsMuted(false)
  }

  const handleMuteToggle = () => {
    if (!audioRef.current) return
    if (isMuted) {
      audioRef.current.volume = volume
      setIsMuted(false)
    } else {
      audioRef.current.volume = 0
      setIsMuted(true)
    }
  }

  const handleTimeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newTime = parseFloat(e.target.value)
    hasInteractedRef.current = true
    setCurrentTime(newTime)
    if (audioRef.current) audioRef.current.currentTime = newTime
  }

  const toggleSpeedMenu = () => {
    setShowSpeedMenu(prev => !prev)
    setShowChapters(false)
    setShowSleepMenu(false)
  }

  const toggleChapters = () => {
    setShowChapters(prev => !prev)
    setShowSpeedMenu(false)
    setShowSleepMenu(false)
  }

  const toggleSleepMenu = () => {
    setShowSleepMenu(prev => !prev)
    setShowSpeedMenu(false)
    setShowChapters(false)
  }

  const sleepLabel =
    sleepTimer.type === 'timed'
      ? formatTime(sleepRemainingSec)
      : sleepTimer.type === 'end_of_chapter'
        ? 'Chapter'
        : null

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0

  return (
    <>
      {/* Persistent Audio Element (stays mounted in both fullscreen & mini-player modes) */}
      {audioSrc && (
        <audio
          ref={audioRef}
          src={audioSrc}
          preload="auto"
          onPlay={() => {
            setIsPlaying(true)
            setIsLoading(false)
            setAudioError(null)
            hasInteractedRef.current = true
            if (audioRef.current) audioRef.current.playbackRate = playbackSpeed
          }}
          onPause={() => setIsPlaying(false)}
          onError={(e) => {
            const code = e.currentTarget.error?.code
            const msg = e.currentTarget.error?.message || `Audio playback error${code ? ` (code ${code})` : ''}`
            console.error('Audio element error:', msg)
            setAudioError(msg)
            setIsLoading(false)
            setIsPlaying(false)
          }}
          onLoadedMetadata={(e) => {
            const dur = e.currentTarget.duration
            setDuration(dur)
            setIsLoading(false)
            e.currentTarget.playbackRate = playbackSpeed

            const offlineRec = useOfflineStore.getState().downloadedBooks[book.id]
            const rawLoc =
              offlineRec?.pendingProgressSync && offlineRec.book.progress_location
                ? offlineRec.book.progress_location
                : book.progress_location || offlineRec?.book.progress_location

            if (rawLoc) {
              const startSecs = parseFloat(rawLoc)
              if (!isNaN(startSecs) && startSecs > 0 && startSecs < dur) {
                e.currentTarget.currentTime = startSecs
                setCurrentTime(startSecs)
                lastSavedTimeRef.current = startSecs
              }
            }
          }}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onEnded={() => setIsPlaying(false)}
        />
      )}

      {/* Full-screen Player View */}
      {!minimized && (
        <div className="fixed inset-0 z-50 bg-surface flex flex-col">
          {/* Top Bar: Minimize + Close */}
          <div className="flex items-center justify-between px-4 py-3 shrink-0">
            <button
              type="button"
              onClick={onMinimize}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-raised hover:bg-surface-high border border-line text-xs font-medium text-ink transition-colors"
              aria-label="Minimize to mini player"
            >
              <ChevronDown size={16} />
              <span>Minimize</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg bg-surface-raised hover:bg-surface-high border border-line text-ink transition-colors"
              aria-label="Stop and close player"
              title="Stop and close player"
            >
              <X size={18} />
            </button>
          </div>

          {/* Main Content Area (Cover Art) */}
          <div className="flex-1 flex items-center justify-center px-8 pb-6 min-h-0">
            <div className="w-full max-w-md aspect-square max-h-full rounded-2xl overflow-hidden bg-surface-raised border border-line flex items-center justify-center shadow-2xl">
              {coverUrl && !imgError ? (
                <img
                  src={coverUrl}
                  alt={metadata?.title || book.title || book.filename}
                  onError={() => setImgError(true)}
                  className="w-full h-full object-cover"
                  draggable={false}
                />
              ) : (
                <Headphones size={80} className="text-ink-faint" />
              )}
            </div>
          </div>

          {/* Bottom Controls Area */}
          <div className="shrink-0 p-5 sm:p-6 bg-surface-raised border-t border-line flex flex-col gap-5">
            {/* Title and Author */}
            <div className="text-center">
              {audioError && (
                <div className="mb-3 px-3 py-2 rounded-lg bg-danger/10 border border-danger/30 text-danger text-xs max-w-md mx-auto">
                  {audioError}
                </div>
              )}
              <h2 className="text-xl sm:text-2xl font-bold text-ink truncate">
                {metadata?.title || book.title || book.filename}
              </h2>
              {(metadata?.author || metadata?.narrator || book.author) && (
                <div className="text-sm text-ink-muted mt-1 truncate">
                  {(metadata?.author || book.author) && <span>{metadata?.author || book.author}</span>}
                  {(metadata?.author || book.author) && metadata?.narrator && <span> • </span>}
                  {metadata?.narrator && <span>Narrated by {metadata.narrator}</span>}
                </div>
              )}
              <div className="text-xs font-semibold mt-2 flex items-center justify-center gap-1.5">
                {metadata?.chapters && metadata.chapters.length > 0 && currentChapterIndex !== -1 ? (
                  <span className="text-accent flex items-center gap-1.5 truncate max-w-md">
                    <BookOpen size={12} className="shrink-0" />
                    <span className="truncate">{metadata.chapters[currentChapterIndex].title}</span>
                  </span>
                ) : (
                  <span className="text-ink-faint flex items-center gap-1.5">
                    <BookOpen size={12} />
                    <span>No chapters available</span>
                  </span>
                )}
              </div>
            </div>

            {/* Progress Bar */}
            <div className="max-w-3xl w-full mx-auto flex flex-col gap-1.5">
              <input
                type="range"
                min="0"
                max={duration || 0}
                value={currentTime}
                onChange={handleTimeChange}
                className="w-full h-2 bg-surface-high rounded-lg appearance-none cursor-pointer accent-accent"
                disabled={isLoading}
                aria-label="Playback progress"
              />
              <div className="flex justify-between text-xs text-ink-muted font-mono">
                <span>{formatTime(currentTime)}</span>
                <span>-{formatTime(duration - currentTime)}</span>
              </div>
            </div>

            {/* Playback Controls */}
            <div className="flex items-center justify-center gap-6">
              <button
                type="button"
                onClick={() => handleSkip(-15)}
                className="p-3 hover:bg-surface-high rounded-full transition-colors text-ink"
                aria-label="Skip back 15 seconds"
              >
                <SkipBack size={24} />
              </button>

              <button
                type="button"
                onClick={handlePlayPause}
                disabled={!audioSrc}
                className="p-4 bg-accent hover:bg-accent-hover disabled:bg-surface-high text-white rounded-full transition-colors shadow-lg"
                aria-label={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? <Pause size={32} className="fill-current" /> : <Play size={32} className="fill-current ml-1" />}
              </button>

              <button
                type="button"
                onClick={() => handleSkip(15)}
                className="p-3 hover:bg-surface-high rounded-full transition-colors text-ink"
                aria-label="Skip forward 15 seconds"
              >
                <SkipForward size={24} />
              </button>
            </div>

            {/* Volume, Speed, Sleep Timer & Chapters */}
            <div className="flex items-center justify-between max-w-3xl w-full mx-auto pt-1 gap-2">
              {/* Volume */}
              <div className="flex items-center gap-2 w-28 sm:w-32">
                <button
                  type="button"
                  onClick={handleMuteToggle}
                  className="p-2 hover:bg-surface-high rounded-full transition-colors text-ink-muted hover:text-ink"
                  aria-label={isMuted ? 'Unmute' : 'Mute'}
                >
                  {isMuted ? <VolumeX size={18} /> : <Volume2 size={18} />}
                </button>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.01"
                  value={isMuted ? 0 : volume}
                  onChange={handleVolumeChange}
                  className="flex-1 h-1.5 bg-surface-high rounded-lg appearance-none cursor-pointer accent-ink"
                  aria-label="Volume"
                />
              </div>

              {/* Center: Speed + Sleep Timer */}
              <div className="flex items-center gap-2 sm:gap-3">
                {/* Speed */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={toggleSpeedMenu}
                    className="px-2.5 py-1 text-xs font-semibold rounded-md border border-line bg-surface-high text-ink hover:border-line-strong transition-colors"
                    aria-label="Select playback speed"
                  >
                    {playbackSpeed}x
                  </button>
                  {showSpeedMenu && (
                    <div className="absolute bottom-9 left-1/2 -translate-x-1/2 z-20 w-24 max-h-48 overflow-y-auto rounded-lg border border-line bg-surface-raised shadow-xl p-1 flex flex-col gap-0.5">
                      {SPEED_OPTIONS.map((speed) => (
                        <button
                          key={speed}
                          type="button"
                          onClick={() => {
                            setPlaybackSpeed(speed)
                            setShowSpeedMenu(false)
                          }}
                          className={['text-center text-xs py-1 rounded transition-colors', playbackSpeed === speed ? 'bg-accent/15 text-accent font-semibold' : 'text-ink hover:bg-surface-high'].join(' ')}
                        >
                          {speed}x
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Sleep Timer */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={toggleSleepMenu}
                    className={[
                      'inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors',
                      sleepTimer.type !== 'off'
                        ? 'border-accent/40 bg-accent/15 text-accent'
                        : 'border-line bg-surface-high text-ink-muted hover:text-ink hover:border-line-strong',
                    ].join(' ')}
                    aria-label="Sleep timer"
                    title="Sleep timer"
                  >
                    <Moon size={13} />
                    {sleepLabel && <span className="font-mono">{sleepLabel}</span>}
                  </button>
                  {showSleepMenu && (
                    <div className="absolute bottom-9 left-1/2 -translate-x-1/2 z-20 w-40 rounded-lg border border-line bg-surface-raised shadow-xl p-1.5 flex flex-col gap-0.5">
                      <div className="text-[11px] font-semibold px-2 py-1 border-b border-line text-ink-muted mb-0.5">
                        Sleep Timer
                      </div>
                      <button
                        type="button"
                        onClick={() => { setSleepTimer({ type: 'off' }); setShowSleepMenu(false) }}
                        className={['text-left text-xs px-2 py-1.5 rounded transition-colors', sleepTimer.type === 'off' ? 'bg-accent/15 text-accent font-medium' : 'text-ink hover:bg-surface-high'].join(' ')}
                      >
                        Off
                      </button>
                      {SLEEP_MINUTES_OPTIONS.map(mins => (
                        <button
                          key={mins}
                          type="button"
                          onClick={() => {
                            setSleepTimer({ type: 'timed', endsAt: Date.now() + mins * 60_000 })
                            setShowSleepMenu(false)
                          }}
                          className="text-left text-xs px-2 py-1.5 rounded text-ink hover:bg-surface-high transition-colors"
                        >
                          {mins} minutes
                        </button>
                      ))}
                      {metadata?.chapters && metadata.chapters.length > 0 && currentChapterIndex !== -1 && (
                        <button
                          type="button"
                          onClick={() => {
                            setSleepTimer({ type: 'end_of_chapter', chapterIndex: currentChapterIndex })
                            setShowSleepMenu(false)
                          }}
                          className={['text-left text-xs px-2 py-1.5 rounded transition-colors', sleepTimer.type === 'end_of_chapter' ? 'bg-accent/15 text-accent font-medium' : 'text-ink hover:bg-surface-high'].join(' ')}
                        >
                          End of chapter
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <div className="text-xs text-ink-faint hidden sm:block uppercase">
                  {metadata?.format}
                </div>
              </div>

              {/* Chapters */}
              <div className="w-28 sm:w-32 flex justify-end relative">
                {metadata?.chapters && metadata.chapters.length > 0 ? (
                  <>
                    <button
                      type="button"
                      onClick={toggleChapters}
                      className={['p-2 rounded-full transition-colors', showChapters ? 'bg-surface-high text-accent' : 'text-ink-muted hover:text-ink hover:bg-surface-high'].join(' ')}
                      aria-label="Toggle chapter list"
                    >
                      <BookOpen size={18} />
                    </button>
                    {showChapters && (
                      <div className="absolute bottom-10 right-0 z-20 w-64 max-h-64 overflow-y-auto rounded-lg border border-line bg-surface-raised shadow-xl p-2 flex flex-col gap-1">
                        <div className="text-xs font-semibold px-2 py-1 border-b border-line text-ink-muted mb-1">Chapters</div>
                        {metadata.chapters.map((ch, idx) => {
                          const isActive = currentChapterIndex === idx
                          return (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => {
                                if (ch.start_time != null) handleSkipToTime(ch.start_time)
                                setShowChapters(false)
                              }}
                              className={['flex items-center justify-between text-left text-xs px-2 py-1.5 rounded transition-colors', isActive ? 'bg-accent/15 text-accent font-medium' : 'text-ink hover:bg-surface-high'].join(' ')}
                            >
                              <span className="truncate flex-1 pr-2">{ch.title}</span>
                              <span className="text-ink-faint font-mono shrink-0">{formatTime(ch.start_time ?? 0)}</span>
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </>
                ) : (
                  <button
                    type="button"
                    disabled
                    className="p-2 rounded-full text-ink-faint cursor-not-allowed opacity-40"
                    aria-label="No chapters available"
                    title="No chapters available"
                  >
                    <BookOpen size={18} />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Persistent Bottom Mini Player Bar */}
      {minimized && (
        <div className="fixed bottom-0 left-0 right-0 z-40 bg-surface-raised/95 backdrop-blur-md border-t border-line shadow-2xl">
          {/* Thin top progress bar */}
          <div className="w-full h-1 bg-surface-high">
            <div className="h-full bg-accent transition-all duration-200" style={{ width: `${progressPct}%` }} />
          </div>

          <div className="max-w-5xl mx-auto px-3 sm:px-4 py-2 flex items-center gap-3">
            {/* Clickable info area to expand */}
            <button
              type="button"
              onClick={onExpand}
              className="flex items-center gap-3 flex-1 min-w-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"
            >
              <div className="w-10 h-10 rounded-md overflow-hidden bg-surface-card border border-line shrink-0 flex items-center justify-center">
                {coverUrl && !imgError ? (
                  <img
                    src={coverUrl}
                    alt={metadata?.title || book.title || book.filename}
                    onError={() => setImgError(true)}
                    className="w-full h-full object-cover"
                    draggable={false}
                  />
                ) : (
                  <Headphones size={18} className="text-ink-faint" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-ink truncate">
                  {metadata?.title || book.title || book.filename}
                </p>
                <div className="flex items-center gap-2 text-xs text-ink-muted">
                  <span className="font-mono shrink-0">
                    {formatTime(currentTime)} / {formatTime(duration)}
                  </span>
                  {sleepLabel && (
                    <span className="inline-flex items-center gap-1 text-accent font-mono shrink-0">
                      <Moon size={11} />
                      {sleepLabel}
                    </span>
                  )}
                </div>
              </div>
            </button>

            {/* Mini Controls */}
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => handleSkip(-15)}
                className="hidden sm:inline-flex p-2 rounded-full text-ink-muted hover:text-ink hover:bg-surface-high transition-colors"
                aria-label="Skip back 15 seconds"
              >
                <SkipBack size={16} />
              </button>
              <button
                type="button"
                onClick={handlePlayPause}
                disabled={!audioSrc}
                className="p-2.5 rounded-full bg-accent hover:bg-accent-hover text-white transition-colors disabled:opacity-50"
                aria-label={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? <Pause size={16} className="fill-current" /> : <Play size={16} className="fill-current ml-0.5" />}
              </button>
              <button
                type="button"
                onClick={() => handleSkip(15)}
                className="hidden sm:inline-flex p-2 rounded-full text-ink-muted hover:text-ink hover:bg-surface-high transition-colors"
                aria-label="Skip forward 15 seconds"
              >
                <SkipForward size={16} />
              </button>
              <button
                type="button"
                onClick={onExpand}
                className="p-2 rounded-full text-ink-muted hover:text-ink hover:bg-surface-high transition-colors"
                aria-label="Expand player"
                title="Expand player"
              >
                <ChevronUp size={16} />
              </button>
              <button
                type="button"
                onClick={onClose}
                className="p-2 rounded-full text-ink-muted hover:text-danger hover:bg-danger/10 transition-colors"
                aria-label="Close player"
                title="Stop and close"
              >
                <X size={16} />
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

export default function GlobalAudioPlayer() {
  const activeBook = useAudioStore(s => s.activeBook)
  const minimized = useAudioStore(s => s.minimized)
  const minimize = useAudioStore(s => s.minimize)
  const expand = useAudioStore(s => s.expand)
  const close = useAudioStore(s => s.close)

  if (!activeBook) return null

  return (
    <ActiveAudioSession
      key={activeBook.id}
      book={activeBook}
      minimized={minimized}
      onMinimize={minimize}
      onExpand={expand}
      onClose={close}
    />
  )
}
