import React, { FormEvent, useState } from 'react';
import { Loader2, WifiOff, RefreshCw, Eye, EyeOff } from 'lucide-react';
import api from '../api/client';
import { useOfflineStore } from '../offline/store';

interface Props {
  onSuccess: () => void;
}

export default function LoginPage({ onSuccess }: Props) {
  const isOffline = useOfflineStore(s => s.isOffline);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!username.trim() || !password) return;
    setError('');
    setLoading(true);
    try {
      await api.login(username.trim(), password);
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-surface flex items-center justify-center p-4">
      <div className="w-full max-w-sm">
        {/* Logo */}
        <div className="flex flex-col items-center mb-8">
          <img src="/static/icon-192.png" alt="Bookie+ Logo" className="w-14 h-14 mb-4 object-contain rounded-2xl" />
          <h1 className="text-2xl font-semibold text-ink tracking-tight">Bookie+</h1>
        </div>

        {/* Card */}
        <div className="bg-surface-card border border-line rounded-xl p-6">
          {isOffline && (
            <div className="mb-4 px-3 py-3 rounded-lg bg-surface-raised border border-line text-sm text-ink-muted flex flex-col gap-2">
              <div className="flex items-center gap-2 text-ink font-medium">
                <WifiOff className="w-4 h-4 text-accent shrink-0" />
                <span>You&apos;re currently offline</span>
              </div>
              <p className="text-xs leading-relaxed">
                Connect to your Bookie+ server once to sign in and download books for offline reading.
              </p>
              <button
                type="button"
                onClick={onSuccess}
                className="self-start inline-flex items-center gap-1.5 text-xs font-medium text-accent hover:underline"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry connection
              </button>
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate>
            {/* Error */}
            {error && (
              <div className="mb-4 px-3 py-2.5 rounded bg-danger/10 border border-danger/20 text-danger text-sm">
                {error}
              </div>
            )}

            {/* Username */}
            <div className="mb-4">
              <input
                id="username"
                type="text"
                autoComplete="username"
                autoFocus
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full bg-surface-raised border border-line rounded px-3 py-2 text-ink placeholder-ink-muted text-sm focus:outline-none focus:border-accent/50 focus:ring-1 focus:ring-accent/30 transition-colors"
                placeholder="Username"
                disabled={loading}
              />
            </div>

            {/* Password */}
            <div className="mb-6 relative">
              <input
                id="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full bg-surface-raised border border-line rounded pl-3 pr-9 py-2 text-ink placeholder-ink-muted text-sm focus:outline-none focus:border-accent/50 focus:ring-1 focus:ring-accent/30 transition-colors"
                placeholder="Password"
                disabled={loading}
              />
              <button
                type="button"
                onClick={() => setShowPassword(prev => !prev)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink transition-colors"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                tabIndex={-1}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>

            {/* Submit */}
            <button
              type="submit"
              disabled={loading || !username.trim() || !password}
              className="w-full bg-accent hover:bg-accent-hover disabled:opacity-50 disabled:cursor-not-allowed text-white font-medium text-sm py-2.5 rounded transition-colors flex items-center justify-center gap-2"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Signing in…
                </>
              ) : (
                'Sign in'
              )}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
