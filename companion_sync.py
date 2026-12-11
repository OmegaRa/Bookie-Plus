"""
Companion Sync: Whispersync-style progress sync between linked Ebook & Audiobook pairs.

Uses a lightweight hybrid strategy:
  1. Chapter + within-chapter percentage matching (EPUB TOC <-> Audiobook chapters)
  2. Automatic fallback to overall percentage sync when chapters are missing or unmatched
"""

import json
import os
import re
import struct
import zipfile
import xml.etree.ElementTree as ET
from functools import lru_cache
from pathlib import Path
from typing import Optional


# ---------------------------------------------------------------------------
# Title / Author Normalization & Auto-Matching
# ---------------------------------------------------------------------------

_PARENS_RE = re.compile(r"\s*[\(\[].*?[\)\]]")
_SUBTITLE_RE = re.compile(r"\s*[:\-–—]\s+.*$")
_LEADING_ARTICLE_RE = re.compile(r"^(?:the|a|an)\s+", re.I)
_NON_ALNUM_RE = re.compile(r"[^a-z0-9\s]")
_WHITESPACE_RE = re.compile(r"\s+")


def normalize_title(title: Optional[str], strip_subtitle: bool = False) -> str:
    if not title:
        return ""
    s = title.strip()
    s = _PARENS_RE.sub("", s)
    if strip_subtitle:
        s = _SUBTITLE_RE.sub("", s)
    s = s.lower().strip()
    s = _LEADING_ARTICLE_RE.sub("", s)
    s = _NON_ALNUM_RE.sub(" ", s)
    return _WHITESPACE_RE.sub(" ", s).strip()


def normalize_author(author: Optional[str]) -> str:
    if not author:
        return ""
    s = author.strip()
    # Convert "Last, First" -> "First Last"
    if "," in s:
        parts = [p.strip() for p in s.split(",", 1)]
        if len(parts) == 2 and parts[0] and parts[1]:
            s = f"{parts[1]} {parts[0]}"
    s = _NON_ALNUM_RE.sub(" ", s.lower())
    return _WHITESPACE_RE.sub(" ", s).strip()


def match_score(book_a, book_b) -> int:
    """Return a 0..100 confidence score that book_a and book_b are ebook/audiobook twins."""
    if bool(book_a.is_audiobook) == bool(book_b.is_audiobook):
        return 0

    auth_a = normalize_author(book_a.author)
    auth_b = normalize_author(book_b.author)
    same_author = False
    if auth_a and auth_b:
        if auth_a == auth_b or auth_a in auth_b or auth_b in auth_a:
            same_author = True
        else:
            # Check last name match
            last_a = auth_a.split()[-1]
            last_b = auth_b.split()[-1]
            if len(last_a) >= 3 and last_a == last_b:
                same_author = True

    t_a_full = normalize_title(book_a.title or Path(book_a.filename).stem, strip_subtitle=False)
    t_b_full = normalize_title(book_b.title or Path(book_b.filename).stem, strip_subtitle=False)
    t_a_base = normalize_title(book_a.title or Path(book_a.filename).stem, strip_subtitle=True)
    t_b_base = normalize_title(book_b.title or Path(book_b.filename).stem, strip_subtitle=True)

    score = 0
    if t_a_full and t_a_full == t_b_full:
        score = 100 if same_author else 80
    elif t_a_base and t_a_base == t_b_base:
        score = 95 if same_author else 75
    elif t_a_base and t_b_base and (t_a_base in t_b_full or t_b_base in t_a_full):
        if min(len(t_a_base), len(t_b_base)) >= 4:
            score = 88 if same_author else 65
    else:
        # Word overlap fallback (only if same author)
        if same_author and t_a_base and t_b_base:
            wa = set(t_a_base.split())
            wb = set(t_b_base.split())
            if wa and wb:
                overlap = len(wa & wb) / max(len(wa), len(wb))
                if overlap >= 0.75:
                    score = 82

    # Series + series_order boost
    if (
        book_a.series
        and book_b.series
        and book_a.series_order is not None
        and book_b.series_order is not None
        and normalize_title(book_a.series) == normalize_title(book_b.series)
        and abs(float(book_a.series_order) - float(book_b.series_order)) < 0.01
    ):
        score = max(score, 90)

    return score


def find_companion_candidates(book, all_books, limit: int = 8) -> list:
    """Return top candidate opposite-type books sorted by match confidence."""
    scored = []
    for other in all_books:
        if other.id == book.id:
            continue
        if bool(other.is_audiobook) == bool(book.is_audiobook):
            continue
        sc = match_score(book, other)
        if sc >= 60:
            scored.append((sc, other))
    scored.sort(key=lambda pair: (-pair[0], (pair[1].title or pair[1].filename).lower()))
    return [{"score": sc, "book": b.to_dict()} for sc, b in scored[:limit]]


# ---------------------------------------------------------------------------
# EPUB Chapter Extraction (cached by path + mtime)
# ---------------------------------------------------------------------------

def _strip_ns(tag: str) -> str:
    return tag.split("}", 1)[-1] if "}" in tag else tag


@lru_cache(maxsize=64)
def _extract_epub_chapters_cached(path_str: str, mtime: float) -> tuple:
    """Parse EPUB spine + TOC and return tuple of chapter dicts with start_pct/end_pct."""
    chapters = []
    try:
        with zipfile.ZipFile(path_str, "r") as zf:
            names_set = set(zf.namelist())
            if "META-INF/container.xml" not in names_set:
                return ()
            croot = ET.fromstring(zf.read("META-INF/container.xml"))
            opf_path = None
            for elem in croot.iter():
                if _strip_ns(elem.tag) == "rootfile":
                    opf_path = elem.attrib.get("full-path")
                    if opf_path:
                        break
            if not opf_path or opf_path not in names_set:
                return ()

            opf_dir = os.path.dirname(opf_path)

            def resolve_href(base_dir: str, href: str) -> str:
                clean = href.split("#", 1)[0]
                joined = os.path.normpath(os.path.join(base_dir, clean)).replace("\\", "/")
                return joined.lstrip("./")

            opf_root = ET.fromstring(zf.read(opf_path))
            manifest = {}
            nav_href = None
            ncx_href = None
            for elem in opf_root.iter():
                tag = _strip_ns(elem.tag)
                if tag == "item":
                    item_id = elem.attrib.get("id", "")
                    href = elem.attrib.get("href", "")
                    props = elem.attrib.get("properties", "")
                    media = elem.attrib.get("media-type", "")
                    resolved = resolve_href(opf_dir, href)
                    manifest[item_id] = resolved
                    if "nav" in props.split():
                        nav_href = resolved
                    elif media == "application/x-dtbncx+xml":
                        ncx_href = resolved

            # Build spine with byte weights
            spine_items = []
            total_weight = 0
            for elem in opf_root.iter():
                if _strip_ns(elem.tag) == "itemref":
                    idref = elem.attrib.get("idref", "")
                    href = manifest.get(idref)
                    if not href or href not in names_set:
                        continue
                    try:
                        weight = max(1, zf.getinfo(href).file_size)
                    except KeyError:
                        weight = 1
                    spine_items.append({"href": href, "weight": weight, "start": total_weight})
                    total_weight += weight

            if not spine_items or total_weight <= 0:
                return ()

            spine_by_href = {}
            for idx, sp in enumerate(spine_items):
                sp["start_pct"] = sp["start"] / total_weight
                sp["end_pct"] = (sp["start"] + sp["weight"]) / total_weight
                sp["index"] = idx
                spine_by_href[sp["href"]] = sp

            # Parse TOC (EPUB3 nav first, fallback to EPUB2 NCX)
            toc_raw = []
            if nav_href and nav_href in names_set:
                nav_dir = os.path.dirname(nav_href)
                try:
                    nav_root = ET.fromstring(zf.read(nav_href))
                    for nav_el in nav_root.iter():
                        if _strip_ns(nav_el.tag) == "nav":
                            nav_type = " ".join(v for k, v in nav_el.attrib.items() if k.endswith("type"))
                            if not nav_type or "toc" in nav_type:
                                for a_el in nav_el.iter():
                                    if _strip_ns(a_el.tag) == "a" and a_el.attrib.get("href"):
                                        label = "".join(a_el.itertext()).strip()
                                        target = resolve_href(nav_dir, a_el.attrib["href"])
                                        if label and target in spine_by_href:
                                            toc_raw.append((label, target))
                                if toc_raw:
                                    break
                except Exception:
                    pass

            if not toc_raw and ncx_href and ncx_href in names_set:
                ncx_dir = os.path.dirname(ncx_href)
                try:
                    ncx_root = ET.fromstring(zf.read(ncx_href))
                    for np in ncx_root.iter():
                        if _strip_ns(np.tag) == "navPoint":
                            label = ""
                            target = ""
                            for child in np:
                                ctag = _strip_ns(child.tag)
                                if ctag == "navLabel":
                                    label = "".join(child.itertext()).strip()
                                elif ctag == "content" and child.attrib.get("src"):
                                    target = resolve_href(ncx_dir, child.attrib["src"])
                            if label and target in spine_by_href:
                                toc_raw.append((label, target))
                except Exception:
                    pass

            # Deduplicate & compute chapter start_pct / end_pct spans
            seen_hrefs = set()
            ordered = []
            for label, href in toc_raw:
                if href in seen_hrefs:
                    continue
                seen_hrefs.add(href)
                sp = spine_by_href[href]
                ordered.append({
                    "title": label,
                    "href": href,
                    "spine_index": sp["index"],
                    "start_pct": sp["start_pct"],
                    "end_pct": sp["end_pct"],
                })

            ordered.sort(key=lambda c: c["spine_index"])
            for i, ch in enumerate(ordered):
                if i + 1 < len(ordered):
                    ch["end_pct"] = max(ch["end_pct"], ordered[i + 1]["start_pct"])
                else:
                    ch["end_pct"] = 1.0
                chapters.append(ch)
    except Exception:
        return ()

    return tuple(chapters)


def extract_epub_chapters(epub_path: Optional[Path]) -> list:
    if not epub_path or not epub_path.exists() or epub_path.suffix.lower() != ".epub":
        return []
    try:
        mtime = epub_path.stat().st_mtime
    except OSError:
        return []
    return list(_extract_epub_chapters_cached(str(epub_path), mtime))


# ---------------------------------------------------------------------------
# Chapter Matching & Bidirectional Position Conversion
# ---------------------------------------------------------------------------

_ROMAN_MAP = {
    "i": 1, "ii": 2, "iii": 3, "iv": 4, "v": 5, "vi": 6, "vii": 7, "viii": 8, "ix": 9, "x": 10,
    "xi": 11, "xii": 12, "xiii": 13, "xiv": 14, "xv": 15, "xvi": 16, "xvii": 17, "xviii": 18,
    "xix": 19, "xx": 20, "xxi": 21, "xxii": 22, "xxiii": 23, "xxiv": 24, "xxv": 25, "xxvi": 26,
    "xxvii": 27, "xxviii": 28, "xxix": 29, "xxx": 30, "xxxi": 31, "xxxii": 32, "xxxiii": 33,
    "xxxiv": 34, "xxxv": 35, "xxxvi": 36, "xxxvii": 37, "xxxviii": 38, "xxxix": 39, "xl": 40,
}

_WORD_NUMS = {
    "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8,
    "nine": 9, "ten": 10, "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14,
    "fifteen": 15, "sixteen": 16, "seventeen": 17, "eighteen": 18, "nineteen": 19, "twenty": 20,
}

_CHAPTER_NUM_RE = re.compile(
    r"^(?:chapter|ch\.?|part|section|track)?\s*(\d+|[ivxl]+|" + "|".join(_WORD_NUMS.keys()) + r")\b",
    re.I,
)


def _extract_chapter_number(title: str) -> Optional[int]:
    if not title:
        return None
    s = title.strip().lower()
    m = _CHAPTER_NUM_RE.match(s)
    if not m:
        return None
    token = m.group(1).lower()
    if token.isdigit():
        return int(token)
    if token in _ROMAN_MAP:
        return _ROMAN_MAP[token]
    if token in _WORD_NUMS:
        return _WORD_NUMS[token]
    return None


def _norm_chapter_text(title: str) -> str:
    s = _NON_ALNUM_RE.sub(" ", (title or "").lower())
    return _WHITESPACE_RE.sub(" ", s).strip()


def match_chapter_index(source_title: Optional[str], target_chapters: list) -> int:
    """Return matching index in target_chapters (list of dicts with 'title'), or -1."""
    if not source_title or not target_chapters:
        return -1

    src_norm = _norm_chapter_text(source_title)
    if not src_norm:
        return -1

    # 1. Exact normalized title match
    for idx, ch in enumerate(target_chapters):
        if _norm_chapter_text(ch.get("title", "")) == src_norm:
            return idx

    # 2. Special named sections (prologue / epilogue / introduction / preface)
    for keyword in ("prologue", "epilogue", "introduction", "preface", "afterword"):
        if keyword in src_norm:
            for idx, ch in enumerate(target_chapters):
                if keyword in _norm_chapter_text(ch.get("title", "")):
                    return idx

    # 3. Chapter number match (e.g. "Chapter 3" <-> "Chapter 3: The Trap" or "03")
    src_num = _extract_chapter_number(source_title)
    if src_num is not None:
        for idx, ch in enumerate(target_chapters):
            tgt_num = _extract_chapter_number(ch.get("title", ""))
            if tgt_num == src_num:
                return idx

    # 4. Word overlap match
    src_words = {w for w in src_norm.split() if len(w) >= 3 and w not in ("chapter", "part", "the", "and")}
    if src_words:
        best_idx = -1
        best_ratio = 0.0
        for idx, ch in enumerate(target_chapters):
            tgt_words = {
                w for w in _norm_chapter_text(ch.get("title", "")).split()
                if len(w) >= 3 and w not in ("chapter", "part", "the", "and")
            }
            if not tgt_words:
                continue
            ratio = len(src_words & tgt_words) / max(len(src_words), len(tgt_words))
            if ratio >= 0.6 and ratio > best_ratio:
                best_ratio = ratio
                best_idx = idx
        if best_idx != -1:
            return best_idx

    return -1


def _read_mp4_atoms(f, start: int, end: int):
    pos = start
    while pos + 8 <= end:
        f.seek(pos)
        hdr = f.read(8)
        if len(hdr) < 8:
            break
        size, atype = struct.unpack(">I4s", hdr)
        header_len = 8
        if size == 1:
            ext = f.read(8)
            if len(ext) < 8:
                break
            size = struct.unpack(">Q", ext)[0]
            header_len = 16
        elif size == 0:
            size = end - pos
        if size < header_len or pos + size > end:
            break
        yield atype, pos + header_len, pos + size
        pos += size


def extract_mp4_chapters(path: str) -> list:
    """Pure-Python MP4/M4B chapter extractor supporting QuickTime `chap` tracks and Nero `chpl` atoms."""
    try:
        with open(path, "rb") as f:
            f.seek(0, 2)
            fsize = f.tell()
            moov = None
            for atype, s, e in _read_mp4_atoms(f, 0, fsize):
                if atype == b"moov":
                    moov = (s, e)
                    break
            if not moov:
                return []

            tracks = {}
            chap_track_ids = set()
            chpl_chapters = []

            for atype, s, e in _read_mp4_atoms(f, moov[0], moov[1]):
                if atype == b"udta":
                    for ut, us, ue in _read_mp4_atoms(f, s, e):
                        if ut == b"chpl":
                            f.seek(us)
                            data = f.read(ue - us)
                            if len(data) >= 9:
                                ver = data[0]
                                off = 8 if ver == 1 else 4
                                if ver == 1:
                                    count = data[off]
                                    off += 1
                                else:
                                    count = struct.unpack(">I", data[off:off + 4])[0]
                                    off += 4
                                for _ in range(count):
                                    if off + 9 > len(data):
                                        break
                                    ts = struct.unpack(">Q", data[off:off + 8])[0] / 10_000_000.0
                                    slen = data[off + 8]
                                    title = data[off + 9:off + 9 + slen].decode("utf-8", errors="replace").strip()
                                    off += 9 + slen
                                    chpl_chapters.append({"title": title, "start_time": round(ts, 2)})
                elif atype == b"trak":
                    tid = None
                    timescale = 1000
                    stts = []
                    offsets = []
                    sizes = []
                    stsc = []
                    handler = None
                    for tt, ts, te in _read_mp4_atoms(f, s, e):
                        if tt == b"tkhd":
                            f.seek(ts)
                            ver = f.read(1)[0]
                            f.seek(ts + (20 if ver == 1 else 12))
                            tid = struct.unpack(">I", f.read(4))[0]
                        elif tt == b"tref":
                            for rt, rs, re_pos in _read_mp4_atoms(f, ts, te):
                                if rt == b"chap":
                                    f.seek(rs)
                                    raw = f.read(re_pos - rs)
                                    for i in range(0, len(raw) - 3, 4):
                                        chap_track_ids.add(struct.unpack(">I", raw[i:i + 4])[0])
                        elif tt == b"mdia":
                            for mt, ms, me in _read_mp4_atoms(f, ts, te):
                                if mt == b"mdhd":
                                    f.seek(ms)
                                    ver = f.read(1)[0]
                                    f.seek(ms + (20 if ver == 1 else 12))
                                    timescale = struct.unpack(">I", f.read(4))[0] or 1000
                                elif mt == b"hdlr":
                                    f.seek(ms + 8)
                                    handler = f.read(4)
                                elif mt == b"minf":
                                    for nt, ns, ne in _read_mp4_atoms(f, ms, me):
                                        if nt == b"stbl":
                                            for st, ss, se in _read_mp4_atoms(f, ns, ne):
                                                if st == b"stts":
                                                    f.seek(ss + 4)
                                                    cnt = struct.unpack(">I", f.read(4))[0]
                                                    for _ in range(cnt):
                                                        scnt, sdelta = struct.unpack(">II", f.read(8))
                                                        stts.append((scnt, sdelta))
                                                elif st == b"stco":
                                                    f.seek(ss + 4)
                                                    cnt = struct.unpack(">I", f.read(4))[0]
                                                    offsets = list(struct.unpack(f">{cnt}I", f.read(4 * cnt)))
                                                elif st == b"co64":
                                                    f.seek(ss + 4)
                                                    cnt = struct.unpack(">I", f.read(4))[0]
                                                    offsets = list(struct.unpack(f">{cnt}Q", f.read(8 * cnt)))
                                                elif st == b"stsz":
                                                    f.seek(ss + 4)
                                                    sample_size, cnt = struct.unpack(">II", f.read(8))
                                                    if sample_size == 0:
                                                        sizes = list(struct.unpack(f">{cnt}I", f.read(4 * cnt)))
                                                    else:
                                                        sizes = [sample_size] * cnt
                                                elif st == b"stsc":
                                                    f.seek(ss + 4)
                                                    cnt = struct.unpack(">I", f.read(4))[0]
                                                    for _ in range(cnt):
                                                        fc, spc, _ = struct.unpack(">III", f.read(12))
                                                        stsc.append((fc, spc))
                    if tid is not None:
                        tracks[tid] = (handler, timescale, stts, offsets, sizes, stsc)

            for tid in chap_track_ids:
                if tid not in tracks:
                    continue
                handler, timescale, stts, offsets, sizes, stsc = tracks[tid]
                if handler not in (b"text", b"sbtl"):
                    continue
                durations = []
                for scnt, sdelta in stts:
                    durations.extend([sdelta] * scnt)
                sample_offsets = []
                sample_idx = 0
                for ci, chunk_off in enumerate(offsets):
                    chunk_num = ci + 1
                    spc = 1
                    for fc, s_per_c in stsc:
                        if fc <= chunk_num:
                            spc = s_per_c
                    cur_off = chunk_off
                    for _ in range(spc):
                        if sample_idx >= len(sizes):
                            break
                        sample_offsets.append((cur_off, sizes[sample_idx]))
                        cur_off += sizes[sample_idx]
                        sample_idx += 1
                chapters = []
                t = 0.0
                for idx, (off, sz) in enumerate(sample_offsets):
                    title = f"Chapter {idx + 1}"
                    if sz >= 2:
                        f.seek(off)
                        raw = f.read(sz)
                        tlen = struct.unpack(">H", raw[:2])[0]
                        txt = raw[2:2 + tlen].decode("utf-8", errors="replace").strip()
                        if txt:
                            title = txt
                    chapters.append({"title": title, "start_time": round(t, 2)})
                    if idx < len(durations):
                        t += durations[idx] / float(timescale)
                if chapters:
                    return chapters

            return chpl_chapters
    except Exception:
        return []


def parse_audio_chapters(chapters_json: Optional[str], duration: Optional[float]) -> list:
    """Parse Book.chapters JSON into list of {title, start_time, end_time}."""
    if not chapters_json:
        return []
    try:
        raw = json.loads(chapters_json)
    except Exception:
        return []
    if not isinstance(raw, list) or not raw:
        return []

    dur = float(duration or 0)
    parsed = []
    for idx, ch in enumerate(raw):
        if not isinstance(ch, dict):
            continue
        start = float(ch.get("start_time") or 0)
        next_start = float(raw[idx + 1].get("start_time") or 0) if idx + 1 < len(raw) and isinstance(raw[idx + 1], dict) else dur
        end = max(start, next_start if next_start > start else dur)
        parsed.append({
            "title": str(ch.get("title") or "").strip(),
            "start_time": start,
            "end_time": end,
        })
    return parsed


def extract_locator_hints(progress_location: Optional[str]) -> tuple:
    """Extract (chapter_title, within_chapter_progress) if progress_location is Readium Locator JSON."""
    if not progress_location or not progress_location.strip().startswith("{"):
        return (None, None)
    try:
        loc = json.loads(progress_location)
        if not isinstance(loc, dict):
            return (None, None)
        title = loc.get("title")
        locs = loc.get("locations") or {}
        prog = locs.get("progression")
        return (
            str(title).strip() if title else None,
            float(prog) if prog is not None else None,
        )
    except Exception:
        return (None, None)


def compute_ebook_to_audio(
    audio_book,
    ebook_progress: float,
    epub_path: Optional[Path] = None,
    chapter_title: Optional[str] = None,
    chapter_progress: Optional[float] = None,
    read_status: Optional[str] = None,
) -> dict:
    """Map an ebook's reading position onto its linked audiobook."""
    ebook_progress = max(0.0, min(1.0, float(ebook_progress or 0.0)))
    duration = float(audio_book.duration or 0)

    if ebook_progress <= 0.0 and read_status == "unread":
        return {
            "progress": 0.0,
            "progress_location": None,
            "read_status": "unread",
            "method": "reset",
        }

    audio_chapters = parse_audio_chapters(audio_book.chapters, duration)

    # If caller didn't pass chapter_title, infer it from EPUB TOC via ebook_progress
    if not chapter_title and epub_path:
        epub_chapters = extract_epub_chapters(epub_path)
        for ch in epub_chapters:
            if ch["start_pct"] <= ebook_progress <= ch["end_pct"]:
                chapter_title = ch["title"]
                span = max(1e-6, ch["end_pct"] - ch["start_pct"])
                chapter_progress = max(0.0, min(1.0, (ebook_progress - ch["start_pct"]) / span))
                break

    method = "percentage"
    target_sec = ebook_progress * duration if duration > 0 else 0.0
    target_progress = ebook_progress

    if chapter_title and audio_chapters and duration > 0:
        idx = match_chapter_index(chapter_title, audio_chapters)
        if idx != -1:
            ch = audio_chapters[idx]
            ch_dur = max(0.0, ch["end_time"] - ch["start_time"])
            within = max(0.0, min(1.0, float(chapter_progress or 0.0)))
            target_sec = ch["start_time"] + within * ch_dur
            target_progress = max(0.0, min(1.0, target_sec / duration))
            method = "chapter"

    status = read_status or ("finished" if target_progress >= 0.99 else "reading")
    return {
        "progress": round(target_progress, 4),
        "progress_location": str(round(target_sec, 2)) if duration > 0 else None,
        "read_status": status,
        "method": method,
    }


def compute_audio_to_ebook(
    ebook_book,
    audio_book,
    audio_progress: float,
    audio_seconds: Optional[float] = None,
    epub_path: Optional[Path] = None,
    read_status: Optional[str] = None,
) -> dict:
    """Map an audiobook's playback position onto its linked ebook."""
    audio_progress = max(0.0, min(1.0, float(audio_progress or 0.0)))

    if audio_progress <= 0.0 and read_status == "unread":
        return {
            "progress": 0.0,
            "progress_location": None,
            "read_status": "unread",
            "method": "reset",
        }

    duration = float(audio_book.duration or 0)
    sec = float(audio_seconds) if audio_seconds is not None else (audio_progress * duration)
    audio_chapters = parse_audio_chapters(audio_book.chapters, duration)
    epub_chapters = extract_epub_chapters(epub_path)

    method = "percentage"
    target_progress = audio_progress
    target_location = None

    if audio_chapters and epub_chapters and duration > 0:
        active_ch = None
        for ch in audio_chapters:
            if ch["start_time"] <= sec <= ch["end_time"]:
                active_ch = ch
                break
        if active_ch:
            ch_dur = max(1e-6, active_ch["end_time"] - active_ch["start_time"])
            within = max(0.0, min(1.0, (sec - active_ch["start_time"]) / ch_dur))
            idx = match_chapter_index(active_ch["title"], epub_chapters)
            if idx != -1:
                ech = epub_chapters[idx]
                span = max(0.0, ech["end_pct"] - ech["start_pct"])
                target_progress = max(0.0, min(1.0, ech["start_pct"] + within * span))
                # Readium-compatible Locator JSON (supported natively by Bookie-Reader & EpubReader)
                target_location = json.dumps({
                    "href": ech["href"],
                    "type": "application/xhtml+xml",
                    "title": ech["title"],
                    "locations": {
                        "progression": round(within, 4),
                        "totalProgression": round(target_progress, 4),
                    },
                })
                method = "chapter"

    # For PDFs, compute exact page number as progress_location
    if (ebook_book.file_format or "").lower() == "pdf" and ebook_book.page_count:
        page_num = max(1, min(int(ebook_book.page_count), int(round(target_progress * int(ebook_book.page_count)))))
        target_location = str(page_num)

    status = read_status or ("finished" if target_progress >= 0.99 else "reading")
    return {
        "progress": round(target_progress, 4),
        "progress_location": target_location,
        "read_status": status,
        "method": method,
    }
