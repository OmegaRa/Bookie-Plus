import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle, AlertCircle, Info, X, Loader2, WifiOff, RefreshCw } from 'lucide-react';
import api, { isNetworkError } from './api/client';
import { useStore } from './store';
import { useOfflineStore } from './offline/store';
import { Toast, ToastContext } from './contexts/toast';
import LoginPage from './pages/LoginPage';
import SetupPage from './pages/SetupPage';
import LibraryPage from './pages/LibraryPage';
import DownloadsPage from './pages/DownloadsPage';
import UploadPage from './pages/UploadPage';
import SettingsPage from './pages/SettingsPage';
import TopBar from './components/TopBar';
import GlobalAudioPlayer from './components/GlobalAudioPlayer';
import { useAudioStore } from './audio/store';

export const OFFLINE_USER_STORAGE_KEY = 'bookie-offline-user';

interface CachedOfflineUser {
  username: string;
}

function getCachedOfflineUser(): CachedOfflineUser | null {
  try {
    const raw = localStorage.getItem(OFFLINE_USER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedOfflineUser;
    return parsed && typeof parsed.username === 'string' && parsed.username ? parsed : null;
  } catch {
    return null;
  }
}

function setCachedOfflineUser(username: string | null) {
  try {
    if (username) {
      localStorage.setItem(OFFLINE_USER_STORAGE_KEY, JSON.stringify({ username }));
    } else {
      localStorage.removeItem(OFFLINE_USER_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

let _toastId = 0;

function ToastList({ toasts, remove }: { toasts: Toast[]; remove: (id: number) => void }) {
  if (toasts.length === 0) return null;
  return (
    <div className="fixed bottom-5 right-5 z-50 flex flex-col gap-2 w-80 max-w-[calc(100vw-2.5rem)]">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={[
            'toast-item flex items-start gap-3 px-4 py-3 rounded-lg shadow-lg border bg-surface-raised text-ink text-sm',
            t.type === 'error' ? 'border-danger/30' : t.type === 'success' ? 'border-success/30' : 'border-line',
          ].join(' ')}
        >
          {t.type === 'success' && <CheckCircle className="w-4 h-4 text-success mt-0.5 shrink-0" />}
          {t.type === 'error' && <AlertCircle className="w-4 h-4 text-danger mt-0.5 shrink-0" />}
          {t.type === 'info' && <Info className="w-4 h-4 text-accent mt-0.5 shrink-0" />}
          <span className="flex-1">{t.message}</span>
          <button
            onClick={() => remove(t.id)}
            className="text-ink-muted hover:text-ink transition-colors shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}

// ── App ───────────────────────────────────────────────────────────────────

type AuthState = 'loading' | 'first_run' | 'unauthenticated' | 'authenticated';

export default function App() {
  const { view, setView, setUser } = useStore();
  const hasMiniPlayer = useAudioStore(s => Boolean(s.activeBook && s.minimized));
  const isOffline = useOfflineStore(s => s.isOffline);
  const hydrate = useOfflineStore(s => s.hydrate);
  const setNavigatorOnline = useOfflineStore(s => s.setNavigatorOnline);
  const setServerReachable = useOfflineStore(s => s.setServerReachable);
  const syncPendingProgress = useOfflineStore(s => s.syncPendingProgress);
  const queryClient = useQueryClient();

  const [authState, setAuthState] = useState<AuthState>('loading');
  const [retrying, setRetrying] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const prevOfflineRef = useRef<boolean>(isOffline);

  const addToast = useCallback((type: Toast['type'], message: string) => {
    const id = ++_toastId;
    setToasts((prev) => [...prev, { id, type, message }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 4500);
  }, []);

  const removeToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const enterOfflineModeIfPossible = useCallback(async () => {
    setServerReachable(false);
    // Ensure IndexedDB is hydrated so we know if offline books exist
    if (!useOfflineStore.getState().hydrated) {
      await hydrate();
    }
    const cachedUser = getCachedOfflineUser();
    const hasDownloads = Object.keys(useOfflineStore.getState().downloadedBooks).length > 0;

    if (cachedUser || hasDownloads) {
      setAuthState('authenticated');
      setUser({ id: 0, username: cachedUser?.username ?? 'Offline Reader', role: 'user' });
    } else {
      setAuthState('unauthenticated');
      setUser(null);
    }
  }, [hydrate, setServerReachable, setUser]);

  const checkAuth = useCallback(async () => {
    // Fast-path when browser already knows it's offline
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setNavigatorOnline(false);
      await enterOfflineModeIfPossible();
      return;
    }

    try {
      const status = await api.getAuthStatus();
      setNavigatorOnline(true);
      setServerReachable(true);

      if (status.first_run) {
        setCachedOfflineUser(null);
        setAuthState('first_run');
        setUser(null);
      } else if (status.authenticated && status.username) {
        setCachedOfflineUser(status.username);
        setAuthState('authenticated');
        setUser({ id: 0, username: status.username, role: 'user' });
      } else {
        setCachedOfflineUser(null);
        setAuthState('unauthenticated');
        setUser(null);
      }
    } catch (err) {
      if (isNetworkError(err)) {
        await enterOfflineModeIfPossible();
      } else {
        setAuthState('unauthenticated');
        setUser(null);
      }
    }
  }, [enterOfflineModeIfPossible, setNavigatorOnline, setServerReachable, setUser]);

  const handleRetryConnection = useCallback(async () => {
    if (retrying) return;
    setRetrying(true);
    try {
      await checkAuth();
      if (!useOfflineStore.getState().isOffline) {
        const synced = await syncPendingProgress();
        queryClient.invalidateQueries({ queryKey: ['books'] });
        if (synced > 0) {
          addToast('success', `Back online — synced reading progress for ${synced} ${synced === 1 ? 'book' : 'books'}.`);
        } else {
          addToast('success', 'Back online!');
        }
      } else {
        addToast('info', 'Still offline — could not reach your Bookie+ server.');
      }
    } finally {
      setRetrying(false);
    }
  }, [retrying, checkAuth, syncPendingProgress, queryClient, addToast]);

  // Initial hydration, auth check, and theme setup
  useEffect(() => {
    hydrate().then(() => {
      checkAuth();
    });
    const stored = localStorage.getItem('theme') ?? 'system';
    if (stored === 'light') {
      document.documentElement.dataset.theme = 'light';
    } else if (stored === 'dark') {
      document.documentElement.dataset.theme = '';
    } else {
      const prefersLight = window.matchMedia('(prefers-color-scheme: light)').matches;
      document.documentElement.dataset.theme = prefersLight ? 'light' : '';
    }
  }, [hydrate, checkAuth]);

  // Listen for browser online/offline transitions
  useEffect(() => {
    const onOnline = () => {
      setNavigatorOnline(true);
      checkAuth().then(async () => {
        if (!useOfflineStore.getState().isOffline) {
          const synced = await syncPendingProgress();
          queryClient.invalidateQueries({ queryKey: ['books'] });
          if (synced > 0) {
            addToast('success', `Synced offline progress for ${synced} ${synced === 1 ? 'book' : 'books'}.`);
          }
        }
      });
    };
    const onOffline = () => {
      setNavigatorOnline(false);
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [setNavigatorOnline, checkAuth, syncPendingProgress, queryClient, addToast]);

  // Sync pending progress whenever we transition to authenticated + online
  useEffect(() => {
    if (authState === 'authenticated' && !isOffline) {
      syncPendingProgress().then(synced => {
        if (synced > 0) {
          queryClient.invalidateQueries({ queryKey: ['books'] });
          addToast('success', `Synced offline progress for ${synced} ${synced === 1 ? 'book' : 'books'}.`);
        }
      });
    }
  }, [authState, isOffline, syncPendingProgress, queryClient, addToast]);

  // If offline and currently on upload/settings, bounce gently to library/downloads
  useEffect(() => {
    if (isOffline && (view === 'upload' || view === 'settings')) {
      setView('downloads');
    }
    prevOfflineRef.current = isOffline;
  }, [isOffline, view, setView]);

  return (
    <ToastContext.Provider value={{ addToast }}>
      <div className="min-h-screen bg-surface text-ink font-sans">
        {authState === 'loading' && (
          <div className="flex items-center justify-center min-h-screen">
            <Loader2 className="w-8 h-8 text-accent animate-spin" />
          </div>
        )}

        {authState === 'first_run' && (
          <SetupPage onSuccess={checkAuth} />
        )}

        {authState === 'unauthenticated' && (
          <LoginPage onSuccess={checkAuth} />
        )}

        {authState === 'authenticated' && (
          <div className="flex flex-col min-h-screen">
            <TopBar onAuthChange={checkAuth} />

            {isOffline && (
              <div className="bg-surface-raised border-b border-line px-4 py-2 flex items-center justify-between gap-3 text-xs sm:text-sm">
                <div className="flex items-center gap-2 text-ink-muted min-w-0">
                  <WifiOff className="w-4 h-4 text-accent shrink-0" />
                  <span className="truncate">
                    Offline mode — showing books saved on this device
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleRetryConnection}
                  disabled={retrying}
                  className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-line bg-surface-card text-ink text-xs font-medium hover:border-line-strong transition-colors disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${retrying ? 'animate-spin' : ''}`} />
                  {retrying ? 'Checking…' : 'Retry'}
                </button>
              </div>
            )}

            <main className={`flex-1${hasMiniPlayer ? ' pb-20' : ''}`}>
              {(view === 'library' || view === 'upload') && !isOffline && <LibraryPage />}
              {(view === 'downloads' || (isOffline && view !== 'settings')) && <DownloadsPage />}
              {view === 'settings' && !isOffline && <SettingsPage />}
            </main>
            {view === 'upload' && !isOffline && <UploadPage onClose={() => setView('library')} />}
            <GlobalAudioPlayer />
          </div>
        )}

        <ToastList toasts={toasts} remove={removeToast} />
      </div>
    </ToastContext.Provider>
  );
}
