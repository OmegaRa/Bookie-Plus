<img width="98" height="98" alt="Bookie-Plus-new" src="https://github.com/user-attachments/assets/e972297c-ea9f-4b56-a3a5-02f019f1f914" />


# Bookie+

A self-hosted ebook manager built for simplicity. Organize your library, fetch metadata, and send books directly to your eReader.

I have added the ability to host audiobooks, and the ability to listen to audiobooks and read the ebooks from the interface.

[![Discord](https://img.shields.io/discord/1408095311661891796?label=Discord&logo=discord&style=for-the-badge)](https://discord.gg/CrsSPrBwsC)

> This project is built with Claude and Gemini. 

<img width="100%" alt="Bookie+ UI" src="docs/screenshots/library_split.png" />

---

## Features

**Library Management**
- Multi-format support:
  - Ebooks/Documents: EPUB, PDF, MOBI, AZW, AZW3, FB2, DJVU, CBZ, CBR, and TXT
  - Audiobooks: MP3, M4B, M4A, AAC, FLAC, OGG, WMA, and OPUS
- Automatic metadata fetching from Open Library, Apple Books, and Goodreads (with resilient individual entry parsing)
  - **Auto Genre Tagging**: Extracts and normalizes up to 3 clean genre tags per book (e.g. Horror, Fantasy, Sci-Fi, Reference), matching your existing tags or auto-creating new ones (configurable in **Settings → Metadata**)
  - **Series & Book Number Detection**: Automatically detects series names and book numbers (including decimals like `#2.5`) and cross-enriches results across sources
- **EPUB Cleanup**: Tidy EPUB files in place on upload, per book, or across the library—writes Bookie+ metadata into the OPF, removes distributor pages and Calibre/Sigil leftovers, promotes and styles chapter headings, fills empty page titles, rebuilds missing tables of contents, and fixes all-caps TOC entries using the book's own casing (configurable with a live before/after preview in **Settings → EPUB Cleanup**)
- Cover extraction, search, and direct embedding into EPUB files
- Series tracking and tagging (think shelves, minus the complexity)
- **Series Grouping View & Reading Filters**: Switch between Grid, List, and Series views (with per-series completion progress and Standalone drill-down), filter by reading status (*In Progress*, *Unread*, *Completed*) or type (*Ebooks* / *Audiobooks*), search across titles, authors, series, tags, and file formats, and dismiss active filters via quick-clear chips
- **Continue Reading Shelf**: Pick up right where you left off at the top of both the online Library and Offline Library, with one-click progress reset
- **Sort by Book Type**: Easily sort library views by format/type (Ebooks vs. Audiobooks)
- **Clean Author Names**: Bulk-format author metadata written as `Lastname, Firstname` to `Firstname Lastname` with automatic file re-organization on disk

**Organization, Reading & Offline Support**
- Configurable file rename schemes and folder structures, plus a button to open the book.
- **Embedded Ebook Reader**: Read EPUB and PDF files directly in the browser (fully offline-ready with precached PDF.js worker), featuring an interactive progress scrubber with live chapter/page preview, EPUB page columns (*Auto* / *Single* / *Two-Page*), PDF continuous vertical scroll mode, and a *Keep Screen On* wake-lock toggle
- **Audiobook Player**: Persistent bottom **Mini Player** bar so playback continues while browsing, **Sleep Timer** (timed countdown or *End of Chapter*), OS/lock-screen/Bluetooth **MediaSession** controls, built-in pure-Python M4B/MP4 chapter extraction (`chap` & `chpl` atoms) + MP3 ID3 chapters, chapter navigation, and adjustable playback speeds (0.5x to 2.5x)
- **Companion Progress Sync (Ebook ↔ Audiobook)**:
  - **Auto-Link or Manual Pairing**: Automatically pair matching ebooks and audiobooks across your library in one click (**Settings → Library → Auto-Link Ebooks & Audiobooks**), or link/unlink individual pairs (with smart match suggestions) directly inside **Book Details**
  - **Paired Books View**: Switch to the **Paired** view mode (or filter by *Paired Only*) to see all linked ebook + audiobook pairs together with direct **Read** and **Listen** buttons (works in both online and Offline Library)
  - **Chapter-Accurate Sync with Automatic Fallback**: Matches EPUB TOC chapters to audiobook chapter markers and applies your within-chapter position—automatically falling back to overall percentage sync for files without chapter markers
  - **Works Everywhere**: Syncs bidirectionally in Bookie+ (online and offline when both copies are downloaded) and writes Readium-compatible locators & audio timestamps so **Bookie-Reader** picks up synced progress automatically
- **Offline PWA & On-Device Downloads**:
  - Open Bookie+ even when offline or away from your server via a build-time precached Service Worker (requires HTTPS on mobile browsers)
  - Save EPUBs, PDFs, and audiobooks (with covers and chapters) directly to your device for offline reading/listening—individually or in bulk
  - **Offline Library & Storage Manager**: Track space used on your device, sort by largest files first, and remove individual or all downloaded copies to free up space without affecting your server library
  - **Automatic Progress Sync**: Reading and listening progress made offline is queued locally and synced back to your server once reconnected

### Screenshots

- **Series Grouping View** — Group books by series with per-series completion counts and Standalone drill-down

<img width="100%" alt="Series Grouping View" src="docs/screenshots/series_view_dark.png" />

- **Continue Reading & Persistent Mini Player** — Resume in-progress books/audiobooks and keep listening while browsing

<img width="100%" alt="Continue Reading and Mini Player" src="docs/screenshots/mini_player_dark.png" />

- **Ebook Details** — Edit metadata, manage tags/series, link a companion audiobook for progress sync, save for offline reading, or run EPUB Cleanup

<img width="720" alt="Ebook Details" src="docs/screenshots/ebook_detail_dark.png" />

- **Embedded EPUB Reader** — Font size, Auto/Single/Two-Page columns, Keep Screen On, and interactive progress scrubber

<img width="100%" alt="EPUB Reader" src="docs/screenshots/reader_page_dark.png" />

- **Audiobook Details** — Narrator, duration, companion ebook progress sync, offline download, and one-click Listen

<img width="720" alt="Audiobook Details" src="docs/screenshots/audiobook_details_dark.png" />

- **Audiobook Player** — Fullscreen player with Minimize to Mini Player, Sleep Timer, chapters, and playback speed

<img width="100%" alt="Audiobook Player" src="docs/screenshots/audiobook_player_dark.png" />

- **Companion Progress Sync Settings** — Auto-link matching ebooks and audiobooks across your library in one click

<img width="420" alt="Companion Progress Sync Settings" src="docs/screenshots/companion_sync_settings_dark.png" />



>[!NOTE]
>When migrating from a different solution, it is recommended you import your books into Bookie+ to ensure proper metadata management.

## Docker Compose

```yaml
services:
  bookie-plus:
    container_name: bookie-plus
    image: ghcr.io/OmegaRa/bookie-plus:latest
    labels:
        icon: https://github.com/OmegaRa/Bookie-Plus/blob/main/temp_icon.png?raw=true
    ports:
      - "5000:5000"
    volumes:
      # Main configuration, database, keys, and covers
      - /path/to/config:/app/data
      # Maps your host's ebook folder
      - /path/to/your/ebooks:/app/data/books
      # Maps your host's audiobook folder
      - /path/to/your/audiobooks:/app/data/audiobooks
    environment:
      - SESSION_COOKIE_SECURE=false
    restart: unless-stopped
```

Access the UI at http://localhost:5000

## Companion Apps
- Bookie Reader https://github.com/OmegaRa/Bookie-Reader

## License

MIT
