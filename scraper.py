"""Metadata scraping from Open Library, Apple Books, and Goodreads."""
import ipaddress
import re
import time
import logging
from concurrent.futures import ThreadPoolExecutor, as_completed
from urllib.parse import urlparse

import requests
from bs4 import BeautifulSoup

logger = logging.getLogger(__name__)


def _is_safe_url(url: str) -> bool:
    """Return False for non-HTTPS URLs or those resolving to private/loopback addresses."""
    try:
        parsed = urlparse(url)
        if parsed.scheme != "https":
            return False
        host = parsed.hostname or ""
        try:
            addr = ipaddress.ip_address(host)
            if addr.is_private or addr.is_loopback or addr.is_link_local or addr.is_reserved:
                return False
        except ValueError:
            # hostname — block obvious internal names
            if host in ("localhost",) or host.endswith(".local") or host.endswith(".internal"):
                return False
        return True
    except Exception:
        return False

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/120.0.0.0 Safari/537.36"
    )
}


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

# ---------------------------------------------------------------------------
# Genre / category normalization
# ---------------------------------------------------------------------------

# Noise patterns commonly found in Open Library / library catalog subjects
_NOISE_PATTERNS = [
    re.compile(r"^nyt:", re.I),
    re.compile(r"^open_syllabus_project", re.I),
    re.compile(r"^lending library", re.I),
    re.compile(r"^in library", re.I),
    re.compile(r"^protected daisy", re.I),
    re.compile(r"^accessible book", re.I),
    re.compile(r"^internet archive", re.I),
    re.compile(r"^large type", re.I),
    re.compile(r"^bestseller", re.I),
    re.compile(r"new york times", re.I),
    re.compile(r"^award:", re.I),
    re.compile(r"^reading level", re.I),
    re.compile(r"^collectionid:", re.I),
    re.compile(r"^books?$", re.I),
    re.compile(r"^ebooks?$", re.I),
    re.compile(r"^audiobooks?$", re.I),
    re.compile(r"^general$", re.I),
    re.compile(r"^literature$", re.I),
    re.compile(r"^fiction\s*&\s*literature$", re.I),
    re.compile(r"^fiction\s*/\s*general$", re.I),
    re.compile(r"^english\s+", re.I),
    re.compile(r"^american\s+literature", re.I),
    re.compile(r"^british\s+literature", re.I),
    re.compile(r"^translations?\b", re.I),
    re.compile(r"^overdrive\b", re.I),
    re.compile(r"^libby\b", re.I),
    re.compile(r"^\d{4}$"),
]

# Ordered rules: more specific genres first so sub-genres take priority
# Each entry: (Canonical Tag Name, list of compiled regex patterns)
_GENRE_RULES: list[tuple[str, list[re.Pattern]]] = [
    ("Horror", [
        re.compile(r"\bhorror\b", re.I),
        re.compile(r"\bgothic\s+(?:fiction|tales|novels?)\b", re.I),
        re.compile(r"\bghost\s+stor(?:y|ies)\b", re.I),
        re.compile(r"\bsupernatural\s+(?:horror|fiction)\b", re.I),
        re.compile(r"\bvampires?\b", re.I),
        re.compile(r"\bzombies?\b", re.I),
        re.compile(r"\boccult\s+fiction\b", re.I),
    ]),
    ("Sci-Fi", [
        re.compile(r"\bsci[\s-]?fi\b", re.I),
        re.compile(r"\bscience\s+fiction\b", re.I),
        re.compile(r"\bcyberpunk\b", re.I),
        re.compile(r"\bdystopi(?:a|an)\b", re.I),
        re.compile(r"\bspace\s+opera\b", re.I),
        re.compile(r"\btime\s+travel\b", re.I),
        re.compile(r"\bpost[\s-]?apocalyptic\b", re.I),
        re.compile(r"\bextraterrestrial\b", re.I),
    ]),
    ("Fantasy", [
        re.compile(r"\bfantasy\b", re.I),
        re.compile(r"\bmagic(?:al)?\s+(?:realism|fiction)\b", re.I),
        re.compile(r"\bsword\s+and\s+sorcery\b", re.I),
        re.compile(r"\bdragons?\b", re.I),
        re.compile(r"\bwizards?\b", re.I),
        re.compile(r"\bmythology\b", re.I),
        re.compile(r"\bfairy\s+tales?\b", re.I),
    ]),
    ("Thriller", [
        re.compile(r"\bthrillers?\b", re.I),
        re.compile(r"\bsuspense\b", re.I),
        re.compile(r"\bespionage\b", re.I),
        re.compile(r"\bspy\s+(?:stories|fiction|novels?)\b", re.I),
        re.compile(r"\bpsychological\s+fiction\b", re.I),
    ]),
    ("Mystery", [
        re.compile(r"\bmyster(?:y|ies)\b", re.I),
        re.compile(r"\bdetective\b", re.I),
        re.compile(r"\bcrime\s+(?:fiction|novels?|stories)\b", re.I),
        re.compile(r"\bwhodunit\b", re.I),
        re.compile(r"\bnoirs?\b", re.I),
        re.compile(r"\bpolice\s+procedural\b", re.I),
    ]),
    ("True Crime", [
        re.compile(r"\btrue\s+crime\b", re.I),
        re.compile(r"\bcriminology\b", re.I),
    ]),
    ("Romance", [
        re.compile(r"\bromance\b", re.I),
        re.compile(r"\blove\s+stor(?:y|ies)\b", re.I),
        re.compile(r"\bromantic\b", re.I),
    ]),
    ("Historical Fiction", [
        re.compile(r"\bhistorical\s+(?:fiction|novels?|romance)\b", re.I),
    ]),
    ("Adventure", [
        re.compile(r"\badventure\b", re.I),
        re.compile(r"\baction\s*&\s*adventure\b", re.I),
        re.compile(r"\bsurvival\b", re.I),
    ]),
    ("Young Adult", [
        re.compile(r"\byoung\s+adult\b", re.I),
        re.compile(r"\bteen(?:s|agers?)?\s+(?:fiction|&\s*young\s+adult)\b", re.I),
        re.compile(r"\bjuvenile\s+fiction\b", re.I),
    ]),
    ("Children's", [
        re.compile(r"\bchildren'?s?\b", re.I),
        re.compile(r"\bpicture\s+books?\b", re.I),
        re.compile(r"\bmiddle\s+grade\b", re.I),
    ]),
    ("Graphic Novel", [
        re.compile(r"\bgraphic\s+novels?\b", re.I),
        re.compile(r"\bcomics?\b", re.I),
        re.compile(r"\bmanga\b", re.I),
    ]),
    ("Classics", [
        re.compile(r"\bclassics?\b", re.I),
        re.compile(r"\bliterary\s+classics?\b", re.I),
    ]),
    ("Humor", [
        re.compile(r"\bhumou?r\b", re.I),
        re.compile(r"\bcomedy\b", re.I),
        re.compile(r"\bsatire\b", re.I),
    ]),
    ("Western", [
        re.compile(r"\bwesterns?\b", re.I),
        re.compile(r"\bwestern\s+(?:fiction|stories)\b", re.I),
    ]),
    ("Poetry", [
        re.compile(r"\bpoetry\b", re.I),
        re.compile(r"\bpoems?\b", re.I),
    ]),
    ("Drama", [
        re.compile(r"\bdrama\b", re.I),
        re.compile(r"\bplays?\b", re.I),
    ]),
    ("Biography", [
        re.compile(r"\bbiograph(?:y|ies|ical)\b", re.I),
        re.compile(r"\bautobiograph(?:y|ies)\b", re.I),
        re.compile(r"\bmemoirs?\b", re.I),
    ]),
    ("History", [
        re.compile(r"\bhistory\b", re.I),
        re.compile(r"\bworld\s+war\b", re.I),
        re.compile(r"\bmilitary\b", re.I),
        re.compile(r"\bancient\s+civilizations?\b", re.I),
    ]),
    ("Reference", [
        re.compile(r"\breference\b", re.I),
        re.compile(r"\bdictionar(?:y|ies)\b", re.I),
        re.compile(r"\bencyclopedias?\b", re.I),
        re.compile(r"\bhandbooks?\b", re.I),
        re.compile(r"\bmanuals?\b", re.I),
        re.compile(r"\bstudy\s+(?:aids?|guides?)\b", re.I),
        re.compile(r"\btextbooks?\b", re.I),
        re.compile(r"\balmanacs?\b", re.I),
    ]),
    ("Technology", [
        re.compile(r"\bcomputers?\b", re.I),
        re.compile(r"\bprogramming\b", re.I),
        re.compile(r"\bsoftware\b", re.I),
        re.compile(r"\btechnology\b", re.I),
        re.compile(r"\bengineering\b", re.I),
        re.compile(r"\bcybersecurity\b", re.I),
        re.compile(r"\bartificial\s+intelligence\b", re.I),
    ]),
    ("Science", [
        re.compile(r"\bscience\b(?!\s+fiction)", re.I),
        re.compile(r"\bphysics\b", re.I),
        re.compile(r"\bbiology\b", re.I),
        re.compile(r"\bchemistry\b", re.I),
        re.compile(r"\bastronomy\b", re.I),
        re.compile(r"\bmathematics\b", re.I),
        re.compile(r"\bnature\b", re.I),
    ]),
    ("Self-Help", [
        re.compile(r"\bself[\s-]?help\b", re.I),
        re.compile(r"\bpersonal\s+(?:growth|development)\b", re.I),
        re.compile(r"\bproductivity\b", re.I),
        re.compile(r"\bmotivational\b", re.I),
    ]),
    ("Psychology", [
        re.compile(r"\bpsychology\b", re.I),
        re.compile(r"\bmental\s+health\b", re.I),
        re.compile(r"\bneuroscience\b", re.I),
    ]),
    ("Philosophy", [
        re.compile(r"\bphilosophy\b", re.I),
        re.compile(r"\bethics\b", re.I),
        re.compile(r"\bstoicism\b", re.I),
    ]),
    ("Business", [
        re.compile(r"\bbusiness\b", re.I),
        re.compile(r"\beconomics\b", re.I),
        re.compile(r"\bfinance\b", re.I),
        re.compile(r"\binvesting\b", re.I),
        re.compile(r"\bmanagement\b", re.I),
        re.compile(r"\bleadership\b", re.I),
        re.compile(r"\bentrepreneurship\b", re.I),
    ]),
    ("Cooking", [
        re.compile(r"\bcook(?:ing|books?|ery)\b", re.I),
        re.compile(r"\bfood\s*&\s*wine\b", re.I),
        re.compile(r"\brecipes?\b", re.I),
        re.compile(r"\bbaking\b", re.I),
    ]),
    ("Health", [
        re.compile(r"\bhealth\b", re.I),
        re.compile(r"\bfitness\b", re.I),
        re.compile(r"\bnutrition\b", re.I),
        re.compile(r"\bmedicine\b", re.I),
        re.compile(r"\bwellness\b", re.I),
    ]),
    ("Travel", [
        re.compile(r"\btravel\b", re.I),
        re.compile(r"\bguidebooks?\b", re.I),
    ]),
    ("Religion", [
        re.compile(r"\breligion\b", re.I),
        re.compile(r"\bspirituality\b", re.I),
        re.compile(r"\btheology\b", re.I),
        re.compile(r"\bbible\b", re.I),
    ]),
    ("Politics", [
        re.compile(r"\bpolitics?\b", re.I),
        re.compile(r"\bpolitical\s+science\b", re.I),
        re.compile(r"\bgovernment\b", re.I),
        re.compile(r"\bcurrent\s+affairs\b", re.I),
    ]),
    ("Art", [
        re.compile(r"\barts?\s*&\s*(?:photography|architecture|design)\b", re.I),
        re.compile(r"\bphotography\b", re.I),
        re.compile(r"\barchitecture\b", re.I),
        re.compile(r"\bdesign\b", re.I),
    ]),
    ("Music", [
        re.compile(r"\bmusic\b", re.I),
    ]),
    ("Sports", [
        re.compile(r"\bsports?\b", re.I),
        re.compile(r"\boutdoors?\b", re.I),
    ]),
    ("Parenting", [
        re.compile(r"\bparenting\b", re.I),
        re.compile(r"\bfamily\s*&\s*relationships\b", re.I),
    ]),
    ("Crafts & DIY", [
        re.compile(r"\bcrafts?\b", re.I),
        re.compile(r"\bdo[\s-]?it[\s-]?yourself\b", re.I),
        re.compile(r"\bgardening\b", re.I),
        re.compile(r"\bwoodworking\b", re.I),
    ]),
]

# Broad fallback genres — only added if no specific genres matched
_BROAD_GENRE_RULES: list[tuple[str, list[re.Pattern]]] = [
    ("Non-Fiction", [
        re.compile(r"\bnon[\s-]?fiction\b", re.I),
        re.compile(r"\bessays?\b", re.I),
        re.compile(r"\bjournalism\b", re.I),
    ]),
    ("Fiction", [
        re.compile(r"\bfiction\b", re.I),
        re.compile(r"\bnovels?\b", re.I),
        re.compile(r"\bshort\s+stories\b", re.I),
    ]),
]

# Common aliases when matching canonical genres against a user's existing tags
_EXISTING_TAG_ALIASES: dict[str, set[str]] = {
    "Sci-Fi": {"sci-fi", "scifi", "sci fi", "science fiction", "sf"},
    "Non-Fiction": {"non-fiction", "nonfiction", "non fiction"},
    "Self-Help": {"self-help", "self help", "selfhelp"},
    "Young Adult": {"young adult", "ya"},
    "Children's": {"children's", "childrens", "children", "kids"},
    "True Crime": {"true crime", "true-crime"},
    "Graphic Novel": {"graphic novel", "graphic novels", "comics", "manga"},
    "Historical Fiction": {"historical fiction", "historical"},
    "Crafts & DIY": {"crafts & diy", "diy", "crafts"},
}


def _is_noise_subject(text: str) -> bool:
    if not text or len(text) < 2 or len(text) > 80:
        return True
    return any(pat.search(text) for pat in _NOISE_PATTERNS)


def normalize_genres(
    raw_categories,
    existing_tags: list[str] | None = None,
    max_tags: int = 3,
    only_existing: bool = False,
) -> list[str]:
    """Extract up to `max_tags` clean genre tags from raw metadata subjects/genres.

    - Strips noisy library/catalog tags (e.g. 'Protected DAISY', 'In library', 'Books').
    - Maps messy subjects into clean canonical genres (Horror, Fantasy, Sci-Fi, etc.).
    - Reuses matching existing user tags (preserving user's exact casing/naming).
    - When `only_existing=True`, returns only tags that already exist in `existing_tags`.
    """
    if not raw_categories:
        return []

    if isinstance(raw_categories, str):
        items = [s.strip() for s in re.split(r"[,;/|]+", raw_categories) if s.strip()]
    elif isinstance(raw_categories, list):
        items = []
        for entry in raw_categories:
            if not entry:
                continue
            s = str(entry).strip()
            if s:
                items.append(s)
    else:
        return []

    # Lookup map for user's existing tags (case-insensitive)
    existing_map: dict[str, str] = {}
    for t in (existing_tags or []):
        clean = str(t).strip()
        if clean:
            existing_map[clean.lower()] = clean

    def resolve_existing(canonical: str) -> str | None:
        key = canonical.lower()
        if key in existing_map:
            return existing_map[key]
        for alias in _EXISTING_TAG_ALIASES.get(canonical, ()):
            if alias in existing_map:
                return existing_map[alias]
        return None

    matched: list[str] = []
    seen_lower: set[str] = set()

    def add_tag(name: str) -> None:
        if len(matched) >= max_tags:
            return
        low = name.lower()
        if low not in seen_lower:
            seen_lower.add(low)
            matched.append(name)

    # Filter out noise first
    clean_items = [s for s in items if not _is_noise_subject(s)]

    # Pass 1: Direct exact matches against user's existing custom tags
    if existing_map:
        for s in clean_items:
            if len(matched) >= max_tags:
                break
            # Also split sub-parts like "Fiction / Cyberpunk" or "Sci-Fi & Fantasy"
            parts = [s] + [p.strip() for p in re.split(r"[/&]+", s) if p.strip()]
            for part in parts:
                if len(matched) >= max_tags:
                    break
                hit = existing_map.get(part.lower())
                if hit:
                    add_tag(hit)

    # Pass 2: Match specific canonical genres (tally frequency across subjects so the
    # most prominent genres in Open Library's subject list rank first!)
    scores: dict[str, int] = {}
    first_pos: dict[str, int] = {}

    for idx, s in enumerate(clean_items):
        for canonical, patterns in _GENRE_RULES:
            if any(pat.search(s) for pat in patterns):
                scores[canonical] = scores.get(canonical, 0) + 1
                if canonical not in first_pos:
                    first_pos[canonical] = idx

    ranked_specific = sorted(scores.keys(), key=lambda g: (-scores[g], first_pos[g]))

    for canonical in ranked_specific:
        if len(matched) >= max_tags:
            break
        existing_hit = resolve_existing(canonical)
        if existing_hit:
            add_tag(existing_hit)
        elif not only_existing:
            add_tag(canonical)

    # Pass 3: Broad fallback (Fiction / Non-Fiction) only if no specific genre matched
    if not matched:
        for canonical, patterns in _BROAD_GENRE_RULES:
            if len(matched) >= max_tags:
                break
            if any(any(pat.search(s) for pat in patterns) for s in clean_items):
                existing_hit = resolve_existing(canonical)
                if existing_hit:
                    add_tag(existing_hit)
                elif not only_existing:
                    add_tag(canonical)

    return matched


# ---------------------------------------------------------------------------
# Series & series order extraction
# ---------------------------------------------------------------------------

_WORD_NUMBERS: dict[str, float] = {
    "zero": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5,
    "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
    "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15,
    "sixteen": 16, "seventeen": 17, "eighteen": 18, "nineteen": 19, "twenty": 20,
    "first": 1, "second": 2, "third": 3, "fourth": 4, "fifth": 5,
    "sixth": 6, "seventh": 7, "eighth": 8, "ninth": 9, "tenth": 10,
    "eleventh": 11, "twelfth": 12,
    "i": 1, "ii": 2, "iii": 3, "iv": 4, "v": 5,
    "vi": 6, "vii": 7, "viii": 8, "ix": 9, "x": 10,
}

_NUM_TOKEN = (
    r"(?:\d+(?:\.\d+)?|"
    r"one|two|three|four|five|six|seven|eight|nine|ten|"
    r"eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|"
    r"first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth)"
)

_ORDINAL_TOKEN = (
    r"(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|"
    r"1st|2nd|3rd|[4-9]th|1\dth|20th)"
)

_SERIES_BAD_PHRASES = (
    "new york times", "bestselling", "bestseller", "prime video", "netflix",
    "hbo", "motion picture", "television", "tv series", "original series",
    "edition", "unabridged", "abridged", "anniversary", "illustrated",
    "box set", "boxed set", "omnibus", "complete", "collection",
)


def _parse_series_num(raw: str | None) -> float | None:
    if not raw:
        return None
    s = raw.strip().lower()
    if s in _WORD_NUMBERS:
        val = float(_WORD_NUMBERS[s])
    else:
        s = re.sub(r"(?<=\d)(?:st|nd|rd|th)$", "", s)
        try:
            val = float(s)
        except ValueError:
            return None
    if val < 0 or val > 200:
        return None
    return int(val) if val.is_integer() else val


def _clean_series_name(name: str | None) -> str | None:
    if not name:
        return None
    s = name.replace("_", " ").strip()
    s = re.sub(r"\s+", " ", s)
    s = s.strip(" ,;:-–—\"'()[]")
    # Strip trailing generic label words like "series", "novel", "book" and dangling prepositions
    s = re.sub(r"\s+(?:series|novels?|books?)$", "", s, flags=re.I).strip(" ,;:-–—")
    s = re.sub(r"\s+(?:of|the|and|in|to|for|a|an)$", "", s, flags=re.I).strip(" ,;:-–—")
    # Strip leading "the " only if lowercase artifact? Keep proper title casing intact
    if len(s) < 2 or len(s) > 65:
        return None
    low = s.lower()
    if any(bad in low for bad in _SERIES_BAD_PHRASES):
        return None
    # Reject bare numbers or generic words
    if low in ("book", "books", "novel", "novels", "volume", "part", "series", "trilogy", "saga"):
        return None
    return s


# Pattern 1: "Title (Series Name, #1)" or "Title (Series Name #1.5)" or "Title (Series Name, Book 1)"
_PAREN_SERIES_NUM_RE = re.compile(
    rf"\(\s*([^()#]+?)\s*(?:,\s*|\s+)(?:#|(?:book|bk\.?|vol\.?|volume|part|pt\.?)\s+)({_NUM_TOKEN})\s*\)\s*$",
    re.I,
)
# Pattern 2: "Title (Book 1 of the Series Name)" / "Title (Book One of Series)"
_PAREN_BOOK_OF_RE = re.compile(
    rf"\(\s*(?:book|bk\.?|vol\.?|volume|part)\s+({_NUM_TOKEN})\s+(?:of|in)\s+(?:the\s+)?([^()]+?)\s*\)\s*$",
    re.I,
)
# Pattern 3: "Title: Book 1 of the Series Name" or "Title, Book One of the Series Name"
_COLON_BOOK_OF_RE = re.compile(
    rf"[:,\-–—]\s*(?:book|bk\.?|vol\.?|volume|part)\s+({_NUM_TOKEN})\s+(?:of|in)\s+(?:the\s+)?(.+?)\s*$",
    re.I,
)
# Pattern 4: "Title: Series Name, Book 1" or "Title: Series Name #1"
_COLON_SERIES_NUM_RE = re.compile(
    rf"[:\-–—]\s*([^:()]+?)\s*(?:,\s*|\s+)(?:#|(?:book|bk\.?|vol\.?|volume|part)\s+)({_NUM_TOKEN})\s*$",
    re.I,
)
# Pattern 5: Standalone subtitle like "Book One of the Wheel of Time" or "The Stormlight Archive, Book 1"
_SUBTITLE_BOOK_OF_RE = re.compile(
    rf"^(?:a\s+novel\s*[:,\-–—]\s*)?(?:book|bk\.?|vol\.?|volume|part)\s+({_NUM_TOKEN})\s+(?:of|in)\s+(?:the\s+)?(.+?)$",
    re.I,
)
_SUBTITLE_SERIES_NUM_RE = re.compile(
    rf"^([^()#]+?)\s*(?:,\s*|\s+)(?:#|(?:book|bk\.?|vol\.?|volume|part)\s+)({_NUM_TOKEN})$",
    re.I,
)
# Pattern 6: Description blurb patterns (applied only to opening ~400 chars of description)
# Prefix is case-insensitive, while the captured Series Name requires Capitalized Words
# so it stops cleanly before lowercase prose verbs ("begins", "is", "takes", etc.)
_DESC_BOOK_OF_RE = re.compile(
    rf"(?i:\b(?:book|volume)\s+({_NUM_TOKEN})\s+(?:of|in)\s+(?:the\s+)?)"
    r"([A-Z][A-Za-z0-9'’\-]+(?:\s+(?:of|the|and|in|to|for|a|an|[A-Z][A-Za-z0-9'’\-]+)){0,6})"
)
_DESC_ORDINAL_OF_RE = re.compile(
    rf"(?i:\bthe\s+({_ORDINAL_TOKEN})\s+(?:book|volume|novel|installment|entry)\s+(?:of|in)\s+(?:the\s+)?)"
    r"([A-Z][A-Za-z0-9'’\-]+(?:\s+(?:of|the|and|in|to|for|a|an|[A-Z][A-Za-z0-9'’\-]+)){0,6})"
)


def extract_series_info(
    title: str | None = None,
    subtitle: str | None = None,
    subjects: list | str | None = None,
    description: str | None = None,
    collection_name: str | None = None,
) -> tuple[str | None, str | None, float | None]:
    """Extract (clean_title, series_name, series_order) from metadata fields."""
    clean_title = title.strip() if isinstance(title, str) else title
    series: str | None = None
    order: float | None = None

    # 1. Check title for parenthetical or colon series markers
    if clean_title:
        m = _PAREN_SERIES_NUM_RE.search(clean_title)
        if m:
            cand_series = _clean_series_name(m.group(1))
            cand_num = _parse_series_num(m.group(2))
            if cand_series and cand_num is not None:
                series, order = cand_series, cand_num
                stripped = clean_title[:m.start()].strip()
                if stripped:
                    clean_title = stripped

        if not series:
            m = _PAREN_BOOK_OF_RE.search(clean_title)
            if m:
                cand_num = _parse_series_num(m.group(1))
                cand_series = _clean_series_name(m.group(2))
                if cand_series and cand_num is not None:
                    series, order = cand_series, cand_num
                    stripped = clean_title[:m.start()].strip()
                    if stripped:
                        clean_title = stripped

        if not series:
            m = _COLON_BOOK_OF_RE.search(clean_title)
            if m:
                cand_num = _parse_series_num(m.group(1))
                cand_series = _clean_series_name(m.group(2))
                if cand_series and cand_num is not None:
                    series, order = cand_series, cand_num
                    stripped = clean_title[:m.start()].strip()
                    if stripped:
                        clean_title = stripped

        if not series:
            m = _COLON_SERIES_NUM_RE.search(clean_title)
            if m:
                cand_series = _clean_series_name(m.group(1))
                cand_num = _parse_series_num(m.group(2))
                if cand_series and cand_num is not None:
                    series, order = cand_series, cand_num
                    stripped = clean_title[:m.start()].strip()
                    if stripped:
                        clean_title = stripped

    # 2. Check subtitle
    if not series and subtitle and isinstance(subtitle, str):
        sub = subtitle.strip()
        m = _SUBTITLE_BOOK_OF_RE.match(sub)
        if m:
            cand_num = _parse_series_num(m.group(1))
            cand_series = _clean_series_name(m.group(2))
            if cand_series and cand_num is not None:
                series, order = cand_series, cand_num
        else:
            m = _SUBTITLE_SERIES_NUM_RE.match(sub)
            if m:
                cand_series = _clean_series_name(m.group(1))
                cand_num = _parse_series_num(m.group(2))
                if cand_series and cand_num is not None:
                    series, order = cand_series, cand_num

    # 3. Check description opening (e.g., Apple Books publisher blurbs)
    if (not series or order is None) and description and isinstance(description, str):
        plain = re.sub(r"<[^>]+>", " ", description)
        plain = re.sub(r"\s+", " ", plain).strip()[:400]
        for pat in (_DESC_BOOK_OF_RE, _DESC_ORDINAL_OF_RE):
            m = pat.search(plain)
            if m:
                cand_num = _parse_series_num(m.group(1))
                cand_series = _clean_series_name(m.group(2))
                if cand_series and cand_num is not None:
                    if not series:
                        series = cand_series
                    if order is None:
                        order = cand_num
                    break

    # 4. Check Open Library explicit "series:..." subjects
    if not series and subjects:
        subj_list = subjects if isinstance(subjects, list) else [subjects]
        for entry in subj_list:
            if not entry:
                continue
            text = str(entry).strip()
            if text.lower().startswith("series:"):
                raw_series = text.split(":", 1)[1].strip()
                # Handle "series:Name #1" or "series:Name"
                m = _SUBTITLE_SERIES_NUM_RE.match(raw_series.replace("_", " "))
                if m:
                    cand_series = _clean_series_name(m.group(1))
                    cand_num = _parse_series_num(m.group(2))
                    if cand_series:
                        series = cand_series
                        if order is None and cand_num is not None:
                            order = cand_num
                        break
                cand_series = _clean_series_name(raw_series)
                if cand_series:
                    series = cand_series
                    break

    # 5. Fallback to Apple Books collectionName if present and different from title
    if not series and collection_name and isinstance(collection_name, str):
        cand_series = _clean_series_name(collection_name)
        if cand_series and clean_title and cand_series.lower() != clean_title.lower():
            series = cand_series

    return clean_title, series, order


def _normalize_title_key(title: str | None) -> str:
    if not title:
        return ""
    # Strip trailing parentheticals and punctuation for cross-source matching
    base = re.sub(r"\([^)]*\)\s*$", "", title).strip()
    return re.sub(r"[^a-z0-9]+", "", base.lower())


def _clean_list_to_str(val, limit=None) -> str:
    """Safely format lists or single values into a clean comma-separated string."""
    if not val:
        return ""
    if isinstance(val, list):
        items = [str(x).strip() for x in val if x]
        if limit:
            items = items[:limit]
        return ", ".join(items)
    return str(val).strip()


# ---------------------------------------------------------------------------
# Open Library
# ---------------------------------------------------------------------------

def search_open_library(query: str, max_results: int = 10) -> list[dict]:
    """Search Open Library."""
    url = "https://openlibrary.org/search.json"
    params = {
        "q": query,
        "limit": max_results,
        "fields": "key,title,subtitle,author_name,isbn,publisher,first_publish_year,language,number_of_pages_median,subject,cover_i,ratings_average",
    }
    try:
        r = requests.get(url, params=params, timeout=15)
        r.raise_for_status()
        data = r.json()
        results = []
        for doc in data.get("docs", []):
            try:
                results.append(_parse_ol_doc(doc))
            except Exception as e:
                logger.warning("Failed to parse Open Library doc: %s", e)
        return results
    except Exception as exc:
        logger.warning("Open Library search failed: %s", exc)
        return []


def fetch_open_library_by_isbn(isbn: str) -> dict | None:
    results = search_open_library(f"isbn:{isbn}", max_results=1)
    return results[0] if results else None


def _parse_ol_doc(doc: dict) -> dict:
    cover_id = doc.get("cover_i")
    cover_url = f"https://covers.openlibrary.org/b/id/{cover_id}-L.jpg" if cover_id else None
    
    isbns = doc.get("isbn") or []
    if isinstance(isbns, list):
        isbn10 = next((str(i).strip() for i in isbns if i and len(str(i).strip()) == 10), None)
        isbn13 = next((str(i).strip() for i in isbns if i and len(str(i).strip()) == 13), None)
    elif isbns:
        isbn_str = str(isbns).strip()
        isbn10 = isbn_str if len(isbn_str) == 10 else None
        isbn13 = isbn_str if len(isbn_str) == 13 else None
    else:
        isbn10 = isbn13 = None

    raw_subjects = doc.get("subject") or []
    genres = normalize_genres(raw_subjects, max_tags=3)
    clean_title, series, series_order = extract_series_info(
        title=doc.get("title"),
        subtitle=doc.get("subtitle"),
        subjects=raw_subjects,
    )

    return {
        "source": "open_library",
        "title": clean_title,
        "author": _clean_list_to_str(doc.get("author_name")),
        "publisher": _clean_list_to_str(doc.get("publisher"), limit=2),
        "published_date": str(doc.get("first_publish_year") or ""),
        "page_count": doc.get("number_of_pages_median"),
        "categories": _clean_list_to_str(raw_subjects, limit=15),
        "genres": genres,
        "series": series,
        "series_order": series_order,
        "language": _clean_list_to_str(doc.get("language")),
        "isbn": isbn10,
        "isbn13": isbn13,
        "rating": doc.get("ratings_average"),
        "cover_url": cover_url,
    }


# ---------------------------------------------------------------------------
# Apple Books  (great high-res covers, no auth required)
# ---------------------------------------------------------------------------

def search_itunes(query: str, max_results: int = 10) -> list[dict]:
    """Search Apple Books — reliable source of high-res covers."""
    url = "https://itunes.apple.com/search"
    params = {"term": query, "media": "ebook", "limit": max_results}
    try:
        r = requests.get(url, params=params, timeout=10)
        r.raise_for_status()
        data = r.json()
        results = []
        for item in data.get("results", []):
            try:
                raw_cover = item.get("artworkUrl100", "")
                # Upgrade thumbnail to high-res
                cover_url = raw_cover.replace("100x100bb", "1500x1500bb") if raw_cover else None
                raw_genres = item.get("genres", [])
                genres = normalize_genres(raw_genres, max_tags=3)
                clean_title, series, series_order = extract_series_info(
                    title=item.get("trackName"),
                    description=item.get("description"),
                    collection_name=item.get("collectionName"),
                )
                results.append({
                    "source": "itunes",
                    "title": clean_title,
                    "author": item.get("artistName"),
                    "publisher": item.get("sellerName"),
                    "published_date": (item.get("releaseDate") or "")[:4],
                    "page_count": None,
                    "categories": ", ".join(raw_genres),
                    "genres": genres,
                    "series": series,
                    "series_order": series_order,
                    "language": None,
                    "isbn": None,
                    "isbn13": None,
                    "rating": None,
                    "cover_url": cover_url,
                })
            except Exception as e:
                logger.warning("Failed to parse iTunes item: %s", e)
        return results
    except Exception as exc:
        logger.warning("Apple Books search failed: %s", exc)
        return []


# ---------------------------------------------------------------------------
# Goodreads (scrape)
# ---------------------------------------------------------------------------

def search_goodreads(query: str, max_results: int = 10) -> list[dict]:
    """Search Goodreads (web scrape)."""
    url = f"https://www.goodreads.com/search?q={requests.utils.quote(query)}&search_type=books"
    try:
        r = requests.get(url, headers=HEADERS, timeout=15)
        r.raise_for_status()
        soup = BeautifulSoup(r.text, "lxml")
        results = []
        for row in soup.select("tr[itemtype='http://schema.org/Book']")[:max_results]:
            item = _parse_gr_row(row)
            if item:
                results.append(item)
        return results
    except Exception as exc:
        logger.warning("Goodreads search failed: %s", exc)
        return []


def fetch_goodreads_book(book_id: str) -> dict | None:
    url = f"https://www.goodreads.com/book/show/{book_id}"
    try:
        r = requests.get(url, headers=HEADERS, timeout=15)
        r.raise_for_status()
        return _parse_gr_book_page(r.text, book_id)
    except Exception as exc:
        logger.warning("Goodreads fetch failed: %s", exc)
        return None


def _parse_gr_row(row) -> dict | None:
    try:
        title_el = row.select_one("a.bookTitle span")
        author_el = row.select_one("a.authorName span")
        cover_el = row.select_one("img")
        link_el = row.select_one("a.bookTitle")
        gr_id = None
        if link_el and link_el.get("href"):
            m = re.search(r"/show/(\d+)", link_el["href"])
            gr_id = m.group(1) if m else None
        cover_url = None
        if cover_el:
            src = cover_el.get("src", "")
            # Strip size constraints to get largest available
            cover_url = re.sub(r"\._\w+_\.jpg", ".jpg", src)
            cover_url = re.sub(r"SX\d+|SY\d+|CR\d+,\d+,\d+,\d+", "", cover_url)
        raw_title = title_el.text.strip() if title_el else None
        clean_title, series, series_order = extract_series_info(title=raw_title)
        return {
            "source": "goodreads",
            "goodreads_id": gr_id,
            "title": clean_title,
            "author": author_el.text.strip() if author_el else None,
            "cover_url": cover_url,
            "publisher": None, "published_date": None,
            "page_count": None, "categories": None, "genres": [], "language": None,
            "series": series, "series_order": series_order,
            "isbn": None, "isbn13": None, "rating": None,
        }
    except Exception:
        return None


def _parse_gr_book_page(html: str, book_id: str) -> dict:
    soup = BeautifulSoup(html, "lxml")

    def txt(sel):
        el = soup.select_one(sel)
        return el.get_text(strip=True) if el else None

    title = txt("h1[data-testid='bookTitle']") or txt("h1.Text__title1")
    series_text = txt("h3.Text__italic a")
    clean_title, series, series_order = extract_series_info(title=title, subtitle=series_text)
    author = txt("span.ContributorLink__name")
    cover_el = soup.select_one("img.ResponsiveImage")
    cover_url = cover_el["src"] if cover_el and cover_el.get("src") else None
    rating_el = soup.select_one("div.RatingStatistics__rating")
    rating = None
    if rating_el:
        try:
            rating = float(rating_el.text.strip())
        except ValueError:
            pass
    pages_el = soup.select_one("p[data-testid='pagesFormat']")
    page_count = None
    if pages_el:
        m = re.search(r"(\d+)\s+pages", pages_el.text)
        page_count = int(m.group(1)) if m else None
    genre_els = soup.select("span.BookPageMetadataSection__genreButton a")
    raw_genres = [el.text.strip() for el in genre_els[:10]] if genre_els else []
    categories = ", ".join(raw_genres[:5]) if raw_genres else None
    genres = normalize_genres(raw_genres, max_tags=3)
    isbn_el = soup.select_one("div[itemprop='isbn']")
    isbn13_val = isbn_el.text.strip() if isbn_el else None

    return {
        "source": "goodreads",
        "goodreads_id": book_id,
        "title": clean_title,
        "author": author,
        "cover_url": cover_url,
        "publisher": None, "published_date": None,
        "page_count": page_count,
        "categories": categories,
        "genres": genres,
        "series": series,
        "series_order": series_order,
        "language": None,
        "isbn": None,
        "isbn13": isbn13_val,
        "rating": rating,
    }



# ---------------------------------------------------------------------------
# Cover search by ISBN (dedicated cover lookup)
# ---------------------------------------------------------------------------

def fetch_cover_urls_for_isbn(isbn: str) -> list[str]:
    """Return a prioritized list of cover image URLs for a given ISBN."""
    clean = re.sub(r"[^0-9X]", "", isbn.upper())
    if len(clean) in (10, 13):
        return [f"https://covers.openlibrary.org/b/isbn/{clean}-L.jpg"]
    return []


# ---------------------------------------------------------------------------
# Unified parallel search
# ---------------------------------------------------------------------------

SOURCE_FNS = {
    "open_library":  search_open_library,
    "itunes":        search_itunes,
    "goodreads":     search_goodreads,
}

DEFAULT_SOURCE_ORDER = ["open_library", "itunes", "goodreads"]

SOURCE_LABELS = {
    "open_library":  "Open Library",
    "itunes":        "Apple Books",
    "goodreads":     "Goodreads",
}


def search_all_sources(
    query: str,
    sources: list[str] | None = None,
    api_keys: dict | None = None,
) -> list[dict]:
    """Search all requested sources in parallel."""
    if sources is None:
        sources = DEFAULT_SOURCE_ORDER
    if api_keys is None:
        api_keys = {}

    active_sources = [s for s in sources if s in SOURCE_FNS]
    results_by_source: dict[str, list[dict]] = {}

    with ThreadPoolExecutor(max_workers=4) as ex:
        futures = {ex.submit(SOURCE_FNS[s], query): s for s in active_sources}
        for fut in as_completed(futures):
            src = futures[fut]
            try:
                results_by_source[src] = fut.result()
            except Exception as exc:
                logger.warning("Source %s failed: %s", src, exc)
                results_by_source[src] = []

    # Return in priority order
    flat: list[dict] = []
    for src in sources:
        flat.extend(results_by_source.get(src, []))

    # Cross-enrich series, series_order, and genres across sources for matching titles
    # (e.g. Open Library often has genres/ISBN while Apple Books / Goodreads has series #)
    best_series: dict[str, tuple[str | None, float | None]] = {}
    best_categories: dict[str, tuple[str | None, list[str]]] = {}

    for item in flat:
        key = _normalize_title_key(item.get("title"))
        if not key:
            continue
        s = item.get("series")
        o = item.get("series_order")
        if s:
            prev_s, prev_o = best_series.get(key, (None, None))
            # Prefer a match that includes both series name and book number
            if prev_s is None or (prev_o is None and o is not None):
                best_series[key] = (s, o)
        cats = item.get("categories")
        genres = item.get("genres") or []
        if genres and key not in best_categories:
            best_categories[key] = (cats, genres)

    for item in flat:
        key = _normalize_title_key(item.get("title"))
        if not key:
            continue
        if key in best_series:
            bs, bo = best_series[key]
            if not item.get("series") and bs:
                item["series"] = bs
            if item.get("series_order") is None and bo is not None:
                item["series_order"] = bo
        if key in best_categories and not item.get("genres"):
            bc, bg = best_categories[key]
            if not item.get("categories") and bc:
                item["categories"] = bc
            item["genres"] = list(bg)

    return flat


_COVER_MAX_BYTES = 10 * 1024 * 1024  # 10 MB — guard against huge/malicious cover URLs


def fetch_cover_image(url: str) -> bytes | None:
    """Download a cover image from a URL, refusing responses larger than 10 MB."""
    if not _is_safe_url(url):
        logger.warning("Blocked cover download from unsafe URL: %s", url)
        return None
    try:
        r = requests.get(url, headers=HEADERS, timeout=15, stream=True)
        r.raise_for_status()
        chunks: list[bytes] = []
        total = 0
        for chunk in r.iter_content(chunk_size=65536):
            total += len(chunk)
            if total > _COVER_MAX_BYTES:
                logger.warning("Cover download from %s aborted: response exceeded %d bytes", url, _COVER_MAX_BYTES)
                return None
            chunks.append(chunk)
        return b"".join(chunks)
    except Exception as exc:
        logger.warning("Cover download failed from %s: %s", url, exc)
        return None
