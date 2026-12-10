import { useEffect, useRef } from 'react'

/**
 * Keeps the device screen awake using the Screen Wake Lock API (supported in
 * modern mobile & desktop browsers / PWAs) while `enabled` is true.
 */
export function useWakeLock(enabled: boolean): boolean {
  const sentinelRef = useRef<any>(null)
  const supported = typeof navigator !== 'undefined' && 'wakeLock' in navigator

  useEffect(() => {
    if (!enabled || !supported) {
      if (sentinelRef.current) {
        sentinelRef.current.release().catch(() => {})
        sentinelRef.current = null
      }
      return
    }

    let cancelled = false

    const acquire = async () => {
      try {
        if (cancelled || document.visibilityState !== 'visible') return
        const lock = await (navigator as any).wakeLock.request('screen')
        if (cancelled) {
          lock.release().catch(() => {})
          return
        }
        sentinelRef.current = lock
        lock.addEventListener('release', () => {
          if (sentinelRef.current === lock) sentinelRef.current = null
        })
      } catch {
        // Wake lock may be rejected by battery saver or browser policy
      }
    }

    const onVisibility = () => {
      if (document.visibilityState === 'visible' && !sentinelRef.current) {
        acquire()
      }
    }

    acquire()
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisibility)
      if (sentinelRef.current) {
        sentinelRef.current.release().catch(() => {})
        sentinelRef.current = null
      }
    }
  }, [enabled, supported])

  return supported
}
