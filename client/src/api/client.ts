import type {
  Book,
  BooksResponse,
  Filters,
  MetaResult,
  Settings,
  Tag,
  User,
  AuthStatus,
  UploadProgressCallback,
  EmailAddress,
  Stats,
  UpdateInfo,
  GroupedSeriesResponse,
  PairedBooksResponse,
} from '../types'

// ─── Base fetch wrapper ───────────────────────────────────────────────────────

async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...options,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers ?? {}),
    },
  })

  if (response.status === 401 && path !== '/api/auth/login') {
    // Force a full page reload so the server can redirect to the login page
    window.location.reload()
    // Return a promise that never resolves so callers don't proceed with stale state
    return new Promise<never>(() => {})
  }

  if (!response.ok) {
    let message = `HTTP ${response.status}`
    try {
      const body = await response.json()
      if (typeof body?.error === 'string') message = body.error
      else if (typeof body?.message === 'string') message = body.message
    } catch {
      // Non-JSON error body — keep the default message
    }
    throw new Error(message)
  }

  // 204 No Content — return undefined cast to T
  if (response.status === 204) {
    return undefined as unknown as T
  }

  const text = await response.text()
  if (!text) return undefined as unknown as T
  try {
    return JSON.parse(text) as T
  } catch {
    throw new Error(`Unexpected non-JSON response from server (${response.status})`)
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function buildQueryString(params: Record<string, unknown>): string {
  const qs = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') qs.set(key, String(value))
  }
  return qs.toString()
}

// ─── Books ────────────────────────────────────────────────────────────────────

export type GetBooksParams = Partial<Filters> & { page?: number; per_page?: number }

export function getBooks(params: GetBooksParams = {}): Promise<BooksResponse> {
  const query = buildQueryString(params as Record<string, unknown>)
  return api<BooksResponse>(`/api/books${query ? `?${query}` : ''}`)
}

export function getBook(id: number): Promise<Book> {
  return api<Book>(`/api/books/${id}`)
}

export function updateBook(id: number, data: Partial<Book>): Promise<Book> {
  return api<Book>(`/api/books/${id}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  })
}

export function deleteBook(id: number): Promise<void> {
  return api<void>(`/api/books/${id}`, { method: 'DELETE' })
}

export function getBookIds(params: Omit<GetBooksParams, 'page' | 'per_page'> = {}): Promise<{ ids: number[] }> {
  const query = buildQueryString(params as Record<string, unknown>)
  return api<{ ids: number[] }>(`/api/books/ids${query ? `?${query}` : ''}`)
}

export function bulkFetchMetadata(ids: number[]): Promise<{ updated: number }> {
  return api<{ updated: number }>('/api/books/bulk-fetch-metadata', {
    method: 'POST',
    body: JSON.stringify({ ids }),
  })
}

export function bulkDeleteBooks(ids: number[]): Promise<{ deleted: number }> {
  return api<{ deleted: number }>('/api/books/bulk-delete', {
    method: 'POST',
    body: JSON.stringify({ ids }),
  })
}

export function bulkAddTag(ids: number[], tag: string): Promise<{ added: number }> {
  return api<{ added: number }>('/api/books/bulk-tag', {
    method: 'POST',
    body: JSON.stringify({ ids, tag }),
  })
}

export function bulkRemoveTag(ids: number[], tag: string): Promise<{ removed: number }> {
  return api<{ removed: number }>('/api/books/bulk-untag', {
    method: 'POST',
    body: JSON.stringify({ ids, tag }),
  })
}

export interface BulkTagsSummaryResponse {
  total_books: number
  tags: { id: number; name: string; count: number }[]
}

export function bulkTagsSummary(ids: number[]): Promise<BulkTagsSummaryResponse> {
  return api<BulkTagsSummaryResponse>('/api/books/bulk-tags-summary', {
    method: 'POST',
    body: JSON.stringify({ ids }),
  })
}

export interface BulkUpdateTagsPayload {
  ids: number[]
  add?: string[]
  remove?: string[]
  replace?: { old_tag: string; new_tag: string }
}

export function bulkUpdateTags(payload: BulkUpdateTagsPayload): Promise<{ success: boolean; updated: number }> {
  return api<{ success: boolean; updated: number }>('/api/books/bulk-update-tags', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

// ─── Series ───────────────────────────────────────────────────────────────────

export function getSeries(): Promise<string[]> {
  return api<string[]>('/api/series')
}

export function getGroupedSeries(
  params: Omit<GetBooksParams, 'page' | 'per_page' | 'series'> = {},
): Promise<GroupedSeriesResponse> {
  const query = buildQueryString(params as Record<string, unknown>)
  return api<GroupedSeriesResponse>(`/api/series/grouped${query ? `?${query}` : ''}`)
}

export function getInProgressBooks(): Promise<{ books: Book[] }> {
  return api<{ books: Book[] }>('/api/books/in-progress')
}

export function getPairedBooks(
  params: Omit<GetBooksParams, 'page' | 'per_page'> = {},
): Promise<PairedBooksResponse> {
  const query = buildQueryString(params as Record<string, unknown>)
  return api<PairedBooksResponse>(`/api/books/paired${query ? `?${query}` : ''}`)
}

// ─── Tags ─────────────────────────────────────────────────────────────────────

export function getTags(): Promise<Tag[]> {
  return api<Tag[]>('/api/tags')
}

export function getBookTags(bookId: number): Promise<Tag[]> {
  return api<Tag[]>(`/api/books/${bookId}/tags`)
}

export function addBookTag(bookId: number, name: string): Promise<Tag> {
  return api<Tag>(`/api/books/${bookId}/tags`, {
    method: 'POST',
    body: JSON.stringify({ name }),
  })
}

export function removeBookTag(bookId: number, tagId: number): Promise<void> {
  return api<void>(`/api/books/${bookId}/tags/${tagId}`, { method: 'DELETE' })
}

// ─── Cover ────────────────────────────────────────────────────────────────────

export function getCoverUrl(bookId: number): string {
  return `/api/books/${bookId}/cover`
}

// ─── Library scan ─────────────────────────────────────────────────────────────

export function scanLibrary(): Promise<{ added: number; removed: number }> {
  return api('/api/books/scan', { method: 'POST' })
}

// ─── Metadata search ──────────────────────────────────────────────────────────

export function searchMeta(query: string): Promise<MetaResult[]> {
  const qs = new URLSearchParams({ q: query })
  return api<MetaResult[]>(`/api/metadata/search?${qs}`)
}

export function applyMeta(bookId: number, meta: MetaResult): Promise<Book> {
  return api<Book>(`/api/books/${bookId}/apply-metadata`, {
    method: 'POST',
    body: JSON.stringify(meta),
  })
}

// ─── Upload ───────────────────────────────────────────────────────────────────

export function uploadFile(
  file: File,
  onProgress?: UploadProgressCallback,
): Promise<Book> {
  return new Promise<Book>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    const formData = new FormData()
    formData.append('file', file)

    xhr.open('POST', '/api/books/upload')
    xhr.withCredentials = true

    if (onProgress) {
      xhr.upload.addEventListener('progress', (event) => {
        if (event.lengthComputable) {
          onProgress(Math.round((event.loaded / event.total) * 100))
        }
      })
    }

    xhr.addEventListener('load', () => {
      if (xhr.status === 401) {
        window.location.reload()
        return
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as Book)
        } catch {
          reject(new Error('Invalid JSON in upload response'))
        }
      } else {
        let message = `Upload failed (HTTP ${xhr.status})`
        try {
          const body = JSON.parse(xhr.responseText)
          if (body?.error) message = body.error
          else if (body?.message) message = body.message
        } catch {
          // keep default message
        }
        reject(new Error(message))
      }
    })

    xhr.addEventListener('error', () => {
      reject(new Error('Network error during upload'))
    })

    xhr.addEventListener('abort', () => {
      reject(new Error('Upload aborted'))
    })

    xhr.send(formData)
  })
}

// ─── Settings ─────────────────────────────────────────────────────────────────

export function getSettings(): Promise<Settings> {
  return api<Settings>('/api/settings')
}

export function saveSettings(data: Partial<Settings>): Promise<Settings> {
  return api<Settings>('/api/settings', {
    method: 'PUT',
    body: JSON.stringify(data),
  })
}

// ─── Auth ─────────────────────────────────────────────────────────────────────

export function login(username: string, password: string): Promise<User> {
  return api<User>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  })
}

export function logout(): Promise<void> {
  return api<void>('/api/auth/logout', { method: 'POST' })
}

export function isNetworkError(err: unknown): boolean {
  if (!err) return false
  if (err instanceof DOMException && err.name === 'AbortError') return true
  if (err instanceof TypeError) return true
  if (err instanceof Error) {
    const msg = err.message.toLowerCase()
    return (
      msg.includes('failed to fetch') ||
      msg.includes('networkerror') ||
      msg.includes('network request failed') ||
      msg.includes('load failed') ||
      msg.includes('aborted') ||
      msg.includes('offline')
    )
  }
  return false
}

export async function getAuthStatus(timeoutMs = 4500): Promise<AuthStatus> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await api<AuthStatus>('/api/auth/status', { signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

// ─── User management ──────────────────────────────────────────────────────────

export function getUsers(): Promise<User[]> {
  return api<User[]>('/api/admin/users')
}

export function createUser(data: {
  username: string
  password: string
  role: string
}): Promise<User> {
  return api<User>('/api/admin/users', {
    method: 'POST',
    body: JSON.stringify(data),
  })
}

export function deleteUser(id: number): Promise<void> {
  return api<void>(`/api/admin/users/${id}`, { method: 'DELETE' })
}

export function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  return api<void>('/api/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({
      current_password: currentPassword,
      new_password: newPassword,
    }),
  })
}

export function adminCreateTag(name: string): Promise<Tag> {
  return api<Tag>('/api/tags', {
    method: 'POST',
    body: JSON.stringify({ name }),
  })
}

export function adminDeleteTag(id: number): Promise<void> {
  return api<void>(`/api/tags/${id}`, { method: 'DELETE' })
}

// ─── Download ─────────────────────────────────────────────────────────────────

export function getDownloadUrl(bookId: number): string {
  return `/api/books/${bookId}/download`
}

// ─── Stats ────────────────────────────────────────────────────────────────────

export function getStats(): Promise<Stats> {
  return api<Stats>('/api/stats')
}

// ─── Update check ─────────────────────────────────────────────────────────────

export function getUpdateInfo(): Promise<UpdateInfo> {
  return api<UpdateInfo>('/api/update-check')
}

// ─── Metadata sources ─────────────────────────────────────────────────────────

export interface MetadataSources {
  all: string[]
  priority: string[]
  disabled: string[]
  labels: Record<string, string>
}

export function getMetadataSources(): Promise<MetadataSources> {
  return api<MetadataSources>('/api/metadata/sources')
}

export function saveMetadataSources(data: { priority: string[]; disabled: string[] }): Promise<MetadataSources> {
  return api<MetadataSources>('/api/metadata/sources', {
    method: 'PUT',
    body: JSON.stringify(data),
  })
}

// ─── Bulk rename ──────────────────────────────────────────────────────────────

export interface BulkRenameResult {
  original: string
  new: string
  changed: boolean
  error?: string
}

export interface BulkRenameResponse {
  results: BulkRenameResult[]
  errors: { original: string; error: string }[]
}

export function bulkRename(apply: boolean): Promise<BulkRenameResponse> {
  return api<BulkRenameResponse>('/api/rename/bulk', {
    method: 'POST',
    body: JSON.stringify({ apply }),
  })
}

export function cleanAuthors(): Promise<{ updated: number }> {
  return api<{ updated: number }>('/api/library/clean-authors', {
    method: 'POST',
  })
}

// ─── Logs ─────────────────────────────────────────────────────────────────────

export function getLogs(level: string): Promise<{ logs: string[] }> {
  return api<{ logs: string[] }>(`/api/logs?level=${encodeURIComponent(level)}`)
}

export function setLogLevel(level: string): Promise<void> {
  return api<void>('/api/logs/level', {
    method: 'PUT',
    body: JSON.stringify({ level }),
  })
}

// ─── Cover ────────────────────────────────────────────────────────────────────

export function setCoverFromUrl(bookId: number, url: string): Promise<Book> {
  return api<Book>(`/api/books/${bookId}/cover`, {
    method: 'POST',
    body: JSON.stringify({ url }),
  })
}

export function uploadCoverFile(bookId: number, file: File): Promise<Book> {
  const formData = new FormData()
  formData.append('file', file)
  return fetch(`/api/books/${bookId}/cover`, {
    method: 'POST', credentials: 'include', body: formData,
  }).then(async r => {
    if (!r.ok) {
      const body = await r.json().catch(() => ({}))
      throw new Error((body as { error?: string }).error ?? `Upload failed (HTTP ${r.status})`)
    }
    return r.json().catch(() => { throw new Error('Invalid response from server') }) as Promise<Book>
  })
}

export function embedCover(bookId: number): Promise<{ success: boolean }> {
  return api<{ success: boolean }>(`/api/books/${bookId}/cover/embed`, { method: 'POST' })
}

// ─── Send test email ──────────────────────────────────────────────────────────

export function sendTestEmail(data: {
  smtp_host: string; smtp_port: string; smtp_user: string
  smtp_password: string; use_tls: boolean; sender_email: string; recipient: string
}): Promise<{ success: boolean; message?: string; error?: string }> {
  return api('/api/settings/test-smtp-send', { method: 'POST', body: JSON.stringify(data) })
}

// ─── Email addresses ──────────────────────────────────────────────────────────

export function getEmailAddresses(): Promise<EmailAddress[]> {
  return api<EmailAddress[]>('/api/email-addresses')
}

export function addEmailAddress(data: { email: string; label?: string; is_default?: boolean }): Promise<EmailAddress> {
  return api<EmailAddress>('/api/email-addresses', {
    method: 'POST',
    body: JSON.stringify(data),
  })
}

export function updateEmailAddress(id: number, data: Partial<Pick<EmailAddress, 'label' | 'email' | 'is_default'>>): Promise<EmailAddress> {
  return api<EmailAddress>(`/api/email-addresses/${id}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  })
}

export function deleteEmailAddress(id: number): Promise<void> {
  return api<void>(`/api/email-addresses/${id}`, { method: 'DELETE' })
}

export function setDefaultEmailAddress(id: number): Promise<EmailAddress> {
  return api<EmailAddress>(`/api/email-addresses/${id}/set-default`, { method: 'POST' })
}

export function sendBook(bookId: number, recipient?: string): Promise<{ success: boolean; message: string }> {
  return api(`/api/books/${bookId}/send`, {
    method: 'POST',
    body: JSON.stringify(recipient ? { recipient } : {}),
  })
}

export interface CompanionOption {
  id: number
  title: string
  author: string | null
  file_format: string
  audio_format: string | null
  is_audiobook: boolean
  companion_id: number | null
}

export interface CompanionInfoResponse {
  companion: Book | null
  candidates: { score: number; book: Book }[]
  available: CompanionOption[]
}

export function getBookCompanion(id: number): Promise<CompanionInfoResponse> {
  return api<CompanionInfoResponse>(`/api/books/${id}/companion`)
}

export function setBookCompanion(
  id: number,
  companionId: number | null,
): Promise<{ book: Book; companion: Book | null }> {
  return api<{ book: Book; companion: Book | null }>(`/api/books/${id}/companion`, {
    method: 'POST',
    body: JSON.stringify({ companion_id: companionId }),
  })
}

export function autoLinkCompanions(): Promise<{
  linked_count: number
  pairs: { ebook_id: number; ebook_title: string; audiobook_id: number; audiobook_title: string; score: number }[]
}> {
  return api(`/api/books/auto-link-companions`, { method: 'POST' })
}

export function saveBookProgress(
  id: number,
  data: {
    progress: number
    progress_location?: string | null
    read_status?: string
    chapter_title?: string
    chapter_progress?: number
  },
): Promise<Book & { companion_synced?: { id: number; progress: number; progress_location: string | null; read_status: string; method: string } }> {
  return api(`/api/books/${id}/progress`, {
    method: 'POST',
    body: JSON.stringify(data),
  })
}

// ─── EPUB Cleanup ─────────────────────────────────────────────────────────────

export interface BulkCleanupResult {
  cleaned: number
  unchanged: number
  skipped: number
  errors: { id: number; title: string | null; error: string }[]
}

export interface CleanupPreviewPageDiff {
  page: string
  before: { title: string; heading: string }
  after: { title: string; heading: string } | null
}

export interface CleanupPreview {
  token?: string
  actions: string[]
  pages: CleanupPreviewPageDiff[]
  toc_before: string[]
  toc_after: string[]
  removed_files: string[]
  added_files: string[]
  page: string | null
  page_before: string
  page_after: string
}

export function cleanupBook(bookId: number): Promise<{ actions: string[]; book: Book }> {
  return api<{ actions: string[]; book: Book }>(`/api/books/${bookId}/cleanup`, {
    method: 'POST',
  })
}

export function bulkCleanupBooks(ids: number[]): Promise<BulkCleanupResult> {
  return api<BulkCleanupResult>('/api/books/bulk-cleanup', {
    method: 'POST',
    body: JSON.stringify({ ids }),
  })
}

export async function cleanupInBatches(
  ids: number[],
  onProgress?: (done: number, total: number) => void,
  batchSize = 10,
): Promise<BulkCleanupResult> {
  const aggregate: BulkCleanupResult = { cleaned: 0, unchanged: 0, skipped: 0, errors: [] }
  for (let i = 0; i < ids.length; i += batchSize) {
    const batch = ids.slice(i, i + batchSize)
    const res = await bulkCleanupBooks(batch)
    aggregate.cleaned += res.cleaned
    aggregate.unchanged += res.unchanged
    aggregate.skipped += res.skipped
    aggregate.errors.push(...res.errors)
    onProgress?.(Math.min(ids.length, i + batch.length), ids.length)
  }
  return aggregate
}

export function previewCleanupSample(steps: string[]): Promise<CleanupPreview> {
  return api<CleanupPreview>('/api/cleanup/sample-preview', {
    method: 'POST',
    body: JSON.stringify({ steps: steps.join(',') }),
  })
}

export async function previewCleanup(file: File, steps: string[]): Promise<CleanupPreview> {
  const formData = new FormData()
  formData.append('file', file)
  formData.append('steps', steps.join(','))
  const r = await fetch('/api/cleanup/preview', {
    method: 'POST',
    credentials: 'include',
    body: formData,
  })
  if (r.status === 401) {
    window.location.reload()
    return new Promise<never>(() => {})
  }
  if (!r.ok) {
    const body = await r.json().catch(() => ({}))
    throw new Error((body as { error?: string }).error ?? `Preview failed (HTTP ${r.status})`)
  }
  return r.json() as Promise<CleanupPreview>
}

export function cleanupPreviewDownloadUrl(token: string): string {
  return `/api/cleanup/preview/${encodeURIComponent(token)}`
}

// ─── Default export (namespace object) ───────────────────────────────────────

export default {
  // Auth
  getAuthStatus,
  login,
  logout,
  changePassword,
  // Books
  getBooks,
  getBook,
  updateBook,
  deleteBook,
  bulkDeleteBooks,
  bulkAddTag,
  bulkRemoveTag,
  bulkTagsSummary,
  bulkUpdateTags,
  // Tags
  getTags,
  getBookTags,
  addBookTag,
  removeBookTag,
  // Cover
  getCoverUrl,
  // Library
  scanLibrary,
  // Metadata
  searchMeta,
  applyMeta,
  // Upload
  uploadFile,
  // Settings
  getSettings,
  saveSettings,
  // User management
  getUsers,
  createUser,
  deleteUser,
  // Series
  getSeries,
  getGroupedSeries,
  getInProgressBooks,
  getPairedBooks,
  // Tags admin
  adminCreateTag,
  adminDeleteTag,
  // Stats
  getStats,
  // Update check
  getUpdateInfo,
  // Download
  getDownloadUrl,
  // Metadata sources
  getMetadataSources,
  saveMetadataSources,
  // Bulk rename
  bulkRename,
  cleanAuthors,
  // Logs
  getLogs,
  setLogLevel,
  // Cover extended
  setCoverFromUrl,
  uploadCoverFile,
  embedCover,
  // Send test email
  sendTestEmail,
  // Email addresses
  getEmailAddresses,
  addEmailAddress,
  updateEmailAddress,
  deleteEmailAddress,
  setDefaultEmailAddress,
  sendBook,
  saveBookProgress,
  getBookCompanion,
  setBookCompanion,
  autoLinkCompanions,
  // EPUB Cleanup
  cleanupBook,
  bulkCleanupBooks,
  cleanupInBatches,
  previewCleanupSample,
  previewCleanup,
  cleanupPreviewDownloadUrl,
}
