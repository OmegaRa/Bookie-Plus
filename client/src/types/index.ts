// ─── Book ────────────────────────────────────────────────────────────────────

export interface Book {
  id: number
  filename: string
  file_format: string
  file_size: number

  // Bibliographic metadata
  title: string | null
  author: string | null
  isbn: string | null
  isbn13: string | null
  publisher: string | null
  published_date: string | null
  language: string | null
  page_count: number | null

  // User metadata
  rating: number | null

  // External IDs
  goodreads_id: string | null

  // Cover
  cover_filename: string | null

  // Series
  series: string | null
  series_order: number | null

  // Audiobook metadata
  is_audiobook: boolean
  duration: number | null
  narrator: string | null
  audio_format: string | null
  chapters: string | null

  // Progress tracking
  read_status?: string
  progress?: number
  progress_location?: string | null
  companion_id?: number | null

  // Timestamps
  date_added: string
  date_modified: string

  // Tags
  tags: string[]
}

// ─── Tag ─────────────────────────────────────────────────────────────────────

export interface Tag {
  id: number
  name: string
  book_count: number
}

// ─── User ────────────────────────────────────────────────────────────────────

export interface User {
  id: number
  username: string
  role: 'admin' | 'user'
}

// ─── Paginated books response ────────────────────────────────────────────────

export interface BooksResponse {
  books: Book[]
  total: number
  pages: number
  page: number
}

// ─── Filters ─────────────────────────────────────────────────────────────────

export type SortField =
  | 'title'
  | 'author'
  | 'type'
  | 'series'
  | 'date_added'
  | 'date_modified'
  | 'published_date'
  | 'rating'
  | 'file_size'
  | 'page_count'

export type ReadStatusFilter = '' | 'reading' | 'unread' | 'finished'

export interface Filters {
  q: string
  format: string
  tag: string
  series: string
  status: ReadStatusFilter
  sort: SortField
  order: 'asc' | 'desc'
}

export interface SeriesGroup {
  name: string
  book_count: number
  completed_count: number
  in_progress_count: number
  cover_book_id: number
  cover_filename: string | null
  authors: string[]
  is_audiobook_only: boolean
}

export interface GroupedSeriesResponse {
  series: SeriesGroup[]
  standalone_count: number
  standalone_books: Book[]
}

export interface PairedBookEntry {
  ebook: Book
  audiobook: Book
}

export interface PairedBooksResponse {
  pairs: PairedBookEntry[]
  total: number
}

// ─── Settings ────────────────────────────────────────────────────────────────

export interface Settings {
  library_name: string
  theme: string
  library_path: string
  cover_path: string
  books_per_page: number
  allow_registration: boolean
  scan_on_startup: boolean
  default_sort: SortField
  default_order: 'asc' | 'desc'
  [key: string]: unknown
}

// ─── Metadata search result ───────────────────────────────────────────────────

export interface MetaResult {
  title: string | null
  author: string | null
  published_date: string | null
  isbn: string | null
  isbn13: string | null
  publisher: string | null
  cover_url: string | null
  categories?: string | null
  genres?: string[]
  series?: string | null
  series_order?: number | null
  source: string
}

// ─── Auth ────────────────────────────────────────────────────────────────────

export interface AuthStatus {
  authenticated: boolean
  username: string | null
  first_run: boolean
}

// ─── Upload progress callback ─────────────────────────────────────────────────

export type UploadProgressCallback = (percent: number) => void

// ─── Email address ────────────────────────────────────────────────────────────

export interface EmailAddress {
  id: number
  label: string
  email: string
  is_default: boolean
}

// ─── Library stats ────────────────────────────────────────────────────────────

export interface Stats {
  total_books: number
  formats: Record<string, number>
  total_size_bytes: number
}

// ─── Update check ─────────────────────────────────────────────────────────────

export interface UpdateInfo {
  update_available: boolean
  current_build?: string
  latest_build?: string
  reason?: string
}
