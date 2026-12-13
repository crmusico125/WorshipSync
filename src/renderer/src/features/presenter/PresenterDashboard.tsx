import React, {
  useEffect,
  useState,
  useCallback,
  useRef,
  useMemo,
} from "react";
import {
  MonitorOff,
  ChevronRight,
  ChevronLeft,
  ChevronDown,
  ChevronUp,
  Music,
  Music2,
  Folder,
  Pencil,
  Cast,
  Play,
  Pause,
  Square,
  AlertCircle,
  X,
  Image as ImageIcon,
  Timer,
  BookOpen,
  Film,
  Volume2,
  RefreshCw,
  Keyboard,
  Search,
  Calendar,
  Tv,
  Repeat,
  SkipBack,
  SkipForward,
  Megaphone,
  Plus,
  Layers,
  CheckCircle2,
  Circle,
  Loader2,
  Shuffle,
  Type,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";

import { useServiceStore, type ServiceDate } from "../../store/useServiceStore";
import LibraryModal from "../../components/LibraryModal";
import BackgroundPickerPanel from "../../components/BackgroundPickerPanel";
import EditLyricsModal from "../../components/EditLyricsModal";
import TranslationPicker from "../../components/TranslationPicker";
import type { AnnouncementCard, DisplayState } from "../../../../../shared/types";
import { fetchBiblePassage, bibleResultToScriptureRef, FREE_TRANSLATIONS, fetchApiBibleTranslations, translationDisplayName, seedTranslationLabel, type BibleTranslation, type BibleApiResult, type BibleApiVerse } from "../../lib/bibleApi";
import { toFileUrl, basenameOf } from "../../lib/utils";
import { parseMediaCollection, type MediaCollectionConfig } from "../../lib/mediaCollection";


// ── Audio singleton — survives PresenterDashboard unmounts ───────────────────
const _audio: {
  el: HTMLAudioElement | null;
  ctx: AudioContext | null;
  analyser: AnalyserNode | null;
  path: string | null;
} = { el: null, ctx: null, analyser: null, path: null };

// ── Types ────────────────────────────────────────────────────────────────────

interface Slide {
  lines: string[];
  sectionLabel: string;
  sectionType: string;
  sectionId: number;
  globalIndex: number;
  cards?: AnnouncementCard[];
}

interface LiveSong {
  lineupItemId: number;
  itemType: "song" | "countdown" | "scripture" | "media" | "media_collection" | "announcement" | "section" | "bible" | "music_player" | "custom_text";
  songId: number;
  title: string;
  artist: string;
  key: string | null;
  ccliNumber: string | null;
  backgroundPath: string | null;
  mediaPath: string | null;
  themeId: number | null;
  styleOverrides: string | null;
  notes: string | null;
  itemStyle: string | null;
  imageScaleMode: 'cover' | 'contain' | 'stretch' | null;
  mediaCollection: string | null;
  musicPlayerDir: string | null;
  customText: string | null;
  displayRouting: 'default' | 'stage_only' | 'both_screens' | null;
  slides: Slide[];
}

interface ThemeStyle {
  fontFamily: string;
  fontSize: number;
  fontWeight: string;
  textColor: string;
  textAlign: "left" | "center" | "right";
  textPosition: "top" | "middle" | "bottom";
  overlayOpacity: number;
  textShadowOpacity: number;
  maxLinesPerSlide: number;
  accentColor?: string;
}

function parseAnnouncementCards(raw: string | null | undefined): AnnouncementCard[] {
  if (!raw) return []
  try {
    const p = JSON.parse(raw)
    if (Array.isArray(p?.cards)) return p.cards
  } catch {}
  return raw.split('\n').filter(l => l.trim()).map((l, i) => ({ id: String(i), heading: l.trim() }))
}

function parseCustomTextSlides(raw: string | null | undefined): { id: string; text: string }[] {
  if (!raw) return []
  try {
    const p = JSON.parse(raw)
    if (Array.isArray(p?.slides)) return p.slides
  } catch {}
  return []
}

function newCustomTextSlide(): { id: string; text: string } {
  return { id: String(Date.now() + Math.random()), text: "" }
}

const BIBLE_BOOKS = [
  "Genesis","Exodus","Leviticus","Numbers","Deuteronomy","Joshua","Judges","Ruth",
  "1 Samuel","2 Samuel","1 Kings","2 Kings","1 Chronicles","2 Chronicles",
  "Ezra","Nehemiah","Esther","Job","Psalms","Proverbs","Ecclesiastes","Song of Solomon",
  "Isaiah","Jeremiah","Lamentations","Ezekiel","Daniel","Hosea","Joel","Amos",
  "Obadiah","Jonah","Micah","Nahum","Habakkuk","Zephaniah","Haggai","Zechariah","Malachi",
  "Matthew","Mark","Luke","John","Acts","Romans",
  "1 Corinthians","2 Corinthians","Galatians","Ephesians","Philippians","Colossians",
  "1 Thessalonians","2 Thessalonians","1 Timothy","2 Timothy","Titus","Philemon",
  "Hebrews","James","1 Peter","2 Peter","1 John","2 John","3 John","Jude","Revelation",
]

const DEFAULT_THEME: ThemeStyle = {
  fontFamily: "Montserrat, sans-serif",
  fontSize: 48,
  fontWeight: "600",
  textColor: "#ffffff",
  textAlign: "center",
  textPosition: "middle",
  overlayOpacity: 45,
  textShadowOpacity: 40,
  maxLinesPerSlide: 2,
};

const SECTION_ABBREVS: Record<string, string> = {
  verse: "V",
  chorus: "C",
  bridge: "B",
  "pre-chorus": "PC",
  intro: "I",
  outro: "O",
  tag: "T",
  interlude: "IL",
  blank: "B",
};

function buildSlidesForSong(
  sections: { id: number; type: string; label: string; lyrics: string }[],
  maxLines = 2,
): Slide[] {
  const slides: Slide[] = [];
  let globalIdx = 0;
  for (const sec of sections) {
    // Split into paragraphs on blank lines — each paragraph boundary forces a new slide
    const paragraphs: string[][] = [];
    let current: string[] = [];
    for (const line of sec.lyrics.split("\n")) {
      if (line.trim() === "") {
        if (current.length > 0) { paragraphs.push(current); current = []; }
      } else {
        current.push(line);
      }
    }
    if (current.length > 0) paragraphs.push(current);

    if (paragraphs.length === 0) {
      // Media/blank slides: create one slide with empty line so background shows
      slides.push({
        lines: [""],
        sectionLabel: sec.label,
        sectionType: sec.type,
        sectionId: sec.id,
        globalIndex: globalIdx++,
      });
      continue;
    }
    for (const para of paragraphs) {
      for (let i = 0; i < para.length; i += maxLines) {
        slides.push({
          lines: para.slice(i, i + maxLines),
          sectionLabel: sec.label,
          sectionType: sec.type,
          sectionId: sec.id,
          globalIndex: globalIdx++,
        });
      }
    }
  }
  slides.push({
    lines: [""],
    sectionLabel: "Blank",
    sectionType: "blank",
    sectionId: -1,
    globalIndex: globalIdx,
  });
  return slides;
}

// ── Component ────────────────────────────────────────────────────────────────

interface Props {
  projectionOpen: boolean;
  onProjectionChange: (open: boolean) => void;
  onExitLive: () => void;
  onSwitchToBuilder?: () => void;
}

export default function PresenterDashboard({
  projectionOpen,
  onProjectionChange,
  onExitLive,
  onSwitchToBuilder,
}: Props) {
  const {
    selectedService,
    lineup,
    loadLineup,
    selectService,
    addSongToLineup,
    addCountdownToLineup,
    addBibleBrowserToLineup,
    addScriptureToLineup,
    addMediaToLineup,
    addAnnouncementToLineup,
    addCustomTextToLineup,
    addMusicPlayerToLineup,
    setMusicPlayerDir,
    reorderLineup,
    mediaLoopPrefs,
    patchImageScaleMode,
    setMediaCollectionConfig,
  } = useServiceStore();

  const [liveSongs, setLiveSongs] = useState<LiveSong[]>([]);
  const [selectedSongIdx, setSelectedSongIdx] = useState(0);
  const [activeSlideIdx, setActiveSlideIdx] = useState(-1);
  const [isBlank, setIsBlank] = useState(false);
  const [isLogo, setIsLogo] = useState(false);
  const [isTextCleared, setIsTextCleared] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [confirmEndShow, setConfirmEndShow] = useState(false);
  const confirmEndTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [defaultTheme, setDefaultTheme] = useState<any>(null);
  const [defaultThemeBg, setDefaultThemeBg] = useState<string | null>(null);
  const defaultScriptureThemeBgRef = useRef<string | null>(null);
  const defaultAnnouncementThemeBgRef = useRef<string | null>(null);
  const [imgScaleMode, setImgScaleMode] = useState<'cover' | 'contain' | 'stretch'>('contain');
  const [mediaCollectionIndex, setMediaCollectionIndex] = useState(0);
  const mediaCollectionIndexRef = useRef(0);
  // Tracks which sub-item is actually live/projected, separate from
  // mediaCollectionIndex which also moves while merely previewing a video
  // (previewing must never look "live" if a different item is on screen).
  const liveMediaCollectionIndexRef = useRef(-1);
  // Set right before previewCollectionItem changes selectedSongIdx, so the
  // generic "reset to item 0" effect below doesn't clobber an explicit pick.
  const suppressCollectionResetRef = useRef(false);
  const mediaCollectionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showCollectionItemRef = useRef<(idx: number) => void>(() => {});
  const [expandedCollectionIds, setExpandedCollectionIds] = useState<Set<number>>(new Set());
  const [showLibrary, setShowLibrary] = useState(false);
  // When set, the Library modal appends picked media to this collection's
  // items instead of creating a new lineup entry.
  const [collectionAppendTarget, setCollectionAppendTarget] = useState<number | null>(null);
  // Accumulates paths across a batch of onAddMedia calls (LibraryModal calls it
  // once per file for "Add as N Separate Items") so a multi-file append doesn't
  // race itself — each call re-reads liveSongs, which lags behind rapid-fire calls.
  const pendingCollectionAppendRef = useRef<string[]>([]);
  // Music player — scanned folder contents + which file is loaded (reuses the
  // standalone audio state/refs below, since only one plays at a time)
  const [scannedSongs, setScannedSongs] = useState<{ path: string; filename: string }[]>([]);
  const scannedSongsRef = useRef<{ path: string; filename: string }[]>([]);
  useEffect(() => { scannedSongsRef.current = scannedSongs; }, [scannedSongs]);
  const [scanningDir, setScanningDir] = useState(false);
  // Every music_player item's scanned folder, keyed by lineupItemId — independent of
  // which one (if any) is currently open on this screen, so the PWA controller can
  // show a track list for any of them, not just the one the desktop happens to have open.
  const [musicPlayerTrackCache, setMusicPlayerTrackCache] = useState<Record<number, { path: string; filename: string }[]>>({});
  const musicPlayerTrackCacheRef = useRef<Record<number, { path: string; filename: string }[]>>({});
  useEffect(() => { musicPlayerTrackCacheRef.current = musicPlayerTrackCache; }, [musicPlayerTrackCache]);
  const [musicPlayerCurrentPath, setMusicPlayerCurrentPath] = useState<string | null>(null);
  const [insertAfterSectionId, setInsertAfterSectionId] = useState<number | null>(null);
  const [showBgPicker, setShowBgPicker] = useState(false);
  const [pendingBgSave, setPendingBgSave] = useState<{ songId: number; lineupItemId: number; itemType: string; path: string | null } | null>(null);
  const [savingBg, setSavingBg] = useState(false);
  const [showEditLyrics, setShowEditLyrics] = useState(false);
  const [editLyricsInitial, setEditLyricsInitial] = useState("");
  const [displays, setDisplays] = useState<
    {
      id: number;
      label: string;
      width: number;
      height: number;
      isPrimary: boolean;
    }[]
  >([]);
  const [selectedDisplayId, setSelectedDisplayId] = useState<
    number | undefined
  >(undefined);
  const [confidenceOpen, setConfidenceOpen] = useState(false);
  const [selectedConfidenceDisplayId, setSelectedConfidenceDisplayId] = useState<number | undefined>(undefined);
  // Stage Presentation Mode — single authoritative state, kept in sync with the
  // main process and (through it) every PWA Controller. See src/main/lib/displayState.ts.
  const [displayState, setDisplayState] = useState<DisplayState>({
    mainBlackout: false,
    confidenceMode: "confidence",
    stagePresentationActive: false,
    autoRouting: null,
    canRestore: false,
  });
  const [outputBarCollapsed, setOutputBarCollapsed] = useState(false);
  const routingUndoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [routingUndoState, setRoutingUndoState] = useState<{
    prevMain: number | undefined;
    prevConf: number | undefined;
  } | null>(null);
  const confidenceSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [confidenceSaveToast, setConfidenceSaveToast] = useState<boolean | null>(null);
  const slideGridRef    = useRef<HTMLDivElement>(null);
  const liveItemIdxRef  = useRef<number>(-1);
  const liveSlideIdxRef = useRef<number>(-1);
  const liveImgScaleModeRef = useRef<'cover' | 'contain' | 'stretch'>('contain');
  const triggerAudioPlayRef  = useRef<(() => void) | null>(null);
  const triggerAudioPauseRef = useRef<(() => void) | null>(null);
  const triggerAudioSelectRef = useRef<((path: string) => void) | null>(null);
  const pendingAudioPlayRef  = useRef<number | null>(null);
  const pendingAudioSelectRef = useRef<{ lineupItemId: number; path: string } | null>(null);
  const triggerVideoPlayRef   = useRef<(() => void) | null>(null);
  const triggerVideoResumeRef = useRef<(() => void) | null>(null);
  const triggerVideoPauseRef  = useRef<(() => void) | null>(null);
  const pendingVideoPlayRef   = useRef<number | null>(null);

  // ── Scripture picker ─────────────────────────────────────────────────────


  // ── Scripture / Bible API ────────────────────────────────────────────────
  const [scriptureTranslation, setScriptureTranslation] = useState("web")
  const [bibleApiKey, setBibleApiKey] = useState<string | null>(null)
  const [availableTranslations, setAvailableTranslations] = useState<BibleTranslation[]>(FREE_TRANSLATIONS)
  const [recentScriptures, setRecentScriptures] = useState<{ query: string; translationId: string; translationLabel: string; reference: string }[]>([])
  const autoProjectRef = useRef(false)
  // Recent-passage chip row can overflow horizontally — track whether there's
  // more to scroll to on each side so the chevron affordances only show when needed.
  const recentChipsRef = useRef<HTMLDivElement | null>(null)
  const [recentCanScrollLeft, setRecentCanScrollLeft] = useState(false)
  const [recentCanScrollRight, setRecentCanScrollRight] = useState(false)
  const updateRecentScrollState = useCallback(() => {
    const el = recentChipsRef.current
    if (!el) { setRecentCanScrollLeft(false); setRecentCanScrollRight(false); return }
    setRecentCanScrollLeft(el.scrollLeft > 2)
    setRecentCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2)
  }, [])
  const scrollRecentChips = (dir: -1 | 1) => {
    recentChipsRef.current?.scrollBy({ left: dir * 160, behavior: "smooth" })
  }
  useEffect(() => { updateRecentScrollState() }, [recentScriptures, updateRecentScrollState])

  useEffect(() => {
    let lastTranslationId: string | null = null
    window.worshipsync.appState.get().then((state: Record<string, unknown>) => {
      if (typeof state.lastBibleTranslation === 'string') lastTranslationId = state.lastBibleTranslation
      if (Array.isArray(state.recentScriptures)) setRecentScriptures(state.recentScriptures as typeof recentScriptures)
    }).catch(() => {})

    window.worshipsync.appState.getBibleApiKey().then(async key => {
      setBibleApiKey(key)
      if (key) {
        try {
          const keyed = await fetchApiBibleTranslations(key)
          const keyedLabels = new Set(keyed.map(t => t.label))
          const free = FREE_TRANSLATIONS.filter(t => !keyedLabels.has(t.label.toUpperCase()))
          const all = [...keyed, ...free]
          setAvailableTranslations(all)
          // Restore last used translation, fall back to NIV then web
          if (lastTranslationId && all.some(t => t.id === lastTranslationId)) {
            setScriptureTranslation(lastTranslationId)
          } else {
            const niv = keyed.find(t => t.label === 'NIV' || t.label.startsWith('NIV'))
            if (niv) setScriptureTranslation(niv.id)
          }
        } catch {
          // Fall back to free translations
        }
      } else if (lastTranslationId && FREE_TRANSLATIONS.some(t => t.id === lastTranslationId)) {
        setScriptureTranslation(lastTranslationId)
      }
    }).catch(() => {})
  }, [])


  const handleScriptureByRef = async (query: string, translationId: string) => {
    const result = await fetchBiblePassage(query, translationId, bibleApiKey)
    await refreshDefaultScriptureBg()
    const prevLen = useServiceStore.getState().lineup.length
    await addScriptureToLineup({ title: result.reference, scriptureRef: bibleResultToScriptureRef(result) })
    const translationLabel = availableTranslations.find(t => t.id === translationId)?.label ?? translationId.toUpperCase()
    const entry = { query, translationId, translationLabel, reference: result.reference }
    const updated = [entry, ...recentScriptures.filter(r => r.query !== entry.query || r.translationId !== entry.translationId)].slice(0, 10)
    setRecentScriptures(updated)
    window.worshipsync.appState.set({ lastBibleTranslation: translationId, recentScriptures: updated }).catch(() => {})
    let selectIdx = prevLen
    if (insertAfterSectionId !== null) {
      const newItemId = useServiceStore.getState().lineup[prevLen]?.id
      await repositionAfterSection(insertAfterSectionId, prevLen)
      if (newItemId !== undefined) {
        const newPos = useServiceStore.getState().lineup.findIndex(item => item.id === newItemId)
        if (newPos >= 0) selectIdx = newPos
      }
    }
    autoProjectRef.current = true
    setSelectedSongIdx(selectIdx)
  }

  // ── Service switcher ─────────────────────────────────────────────────────
  const [showSwitcher, setShowSwitcher] = useState(false);
  const [switcherSearch, setSwitcherSearch] = useState("");
  const [recentServices, setRecentServices] = useState<ServiceDate[]>([]);
  const [switcherResults, setSwitcherResults] = useState<ServiceDate[]>([]);
  const switcherSearchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Countdown state
  const [countdownRunning, setCountdownRunning] = useState(false);
  const [countdownDisplay, setCountdownDisplay] = useState("00:00:00");
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [videoLoop, setVideoLoop] = useState(false);
  const [videoCurrentTime, setVideoCurrentTime] = useState(0);
  const [videoDuration, setVideoDuration] = useState(0);
  const videoTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const videoPreviewRef = useRef<HTMLVideoElement | null>(null);
  const videoTimerStoppedAtRef = useRef<number | null>(null);
  const [audioPlaying, setAudioPlaying] = useState(false);
  const [audioLoop, setAudioLoop] = useState(false);
  const [audioCurrentTime, setAudioCurrentTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const vizFrameRef = useRef<number | null>(null);
  const [waveformBars, setWaveformBars] = useState<number[]>(new Array(64).fill(0));
  const [serviceTime, setServiceTime] = useState("11:00");
  const [serviceTimezone, setServiceTimezone] = useState("America/Los_Angeles");
  const [serviceSchedules, setServiceSchedules] = useState<Array<{
    id: string; dayOfWeek: number; startTime: string; endTime: string;
    label: string; timezone?: string;
  }>>([]);
  const [projectionFontSize, setProjectionFontSize] = useState(48);
  const [scriptureFontSize, setScriptureFontSize]     = useState(48);
  const [scriptureTextAlign, setScriptureTextAlign]   = useState<'left' | 'center'>('center');
  const [scriptureRefPosition, setScriptureRefPosition] = useState<'top' | 'bottom-right' | 'bottom-center' | 'hidden'>('bottom-right');

  // ── Bible Browser state (needs scripture display state above) ────────────
  const [bibleBrowserQuery, setBibleBrowserQuery] = useState("");
  const [bibleBrowserResult, setBibleBrowserResult] = useState<BibleApiResult | null>(null);
  const [bibleBrowserLoading, setBibleBrowserLoading] = useState(false);
  const [bibleBrowserError, setBibleBrowserError] = useState<string | null>(null);
  const [bibleBrowserCompareIds, setBibleBrowserCompareIds] = useState<string[]>([]);
  const [bibleBrowserCompareResults, setBibleBrowserCompareResults] = useState<Record<string, BibleApiResult | null>>({});
  const [bibleBrowserCompareLoadingSet, setBibleBrowserCompareLoadingSet] = useState<Set<string>>(new Set());
  const [bibleBrowserProjectedRef, setBibleBrowserProjectedRef] = useState<string | null>(null);
  const [bibleBrowserProjectedTranslation, setBibleBrowserProjectedTranslation] = useState<string | null>(null);
  // Verse numbers from the original search, kept highlighted once "Read Full
  // Chapter" expands the result to the whole chapter. Non-empty = chapter mode.
  const [bibleBrowserHighlightedVerseNums, setBibleBrowserHighlightedVerseNums] = useState<Set<number>>(new Set());
  // "Jump to verse" — only shown once in chapter mode. Pure navigation (scroll +
  // focus), same as arrow-key nav; doesn't project anything on its own.
  const [jumpVerseInput, setJumpVerseInput] = useState("");
  const [liveBibleVerse, setLiveBibleVerse] = useState<{ text: string; sectionLabel: string; bg: string | undefined } | null>(null);
  // Tracks the path currently live from a media collection, so the output-bar
  // thumbnail can show it (collections have no slides/backgroundPath of their own).
  const [liveMediaCollectionBg, setLiveMediaCollectionBg] = useState<string | undefined>(undefined);

  const SPLIT_DEFAULT = 40;
  const [splitPct, setSplitPct] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('presenter-split-pct');
      if (saved) return Math.max(20, Math.min(75, Number(saved)));
    } catch {}
    return SPLIT_DEFAULT;
  });
  const splitPctRef = useRef(splitPct);
  const centerPanelRef = useRef<HTMLDivElement>(null);
  const bibleBrowserInputRef = useRef<HTMLInputElement | null>(null);
  const verseListRef = useRef<HTMLDivElement | null>(null);
  const liveBibleVerseDataRef = useRef<{ verse: BibleApiVerse; reference: string; translationId?: string } | null>(null);
  const [bibleSuggestions, setBibleSuggestions] = useState<string[]>([]);
  const [bibleSuggestionIdx, setBibleSuggestionIdx] = useState(-1);

  useEffect(() => {
    if (!bibleBrowserProjectedRef || !verseListRef.current) return;
    const el = verseListRef.current.querySelector<HTMLElement>(`[data-verse-ref="${CSS.escape(bibleBrowserProjectedRef)}"]`);
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [bibleBrowserProjectedRef]);

  const bibleBrowserSearch = useCallback(async (q: string, translationId: string, compareIds?: string[]) => {
    const query = q.trim();
    if (!query) return;
    setBibleBrowserLoading(true);
    setBibleBrowserError(null);
    setBibleBrowserResult(null);
    setBibleBrowserCompareResults({});
    setBibleBrowserHighlightedVerseNums(new Set());
    setJumpVerseInput("");
    try {
      const result = await fetchBiblePassage(query, translationId, bibleApiKey);
      setBibleBrowserResult(result);
      if (compareIds?.length) {
        setBibleBrowserCompareLoadingSet(new Set(compareIds));
        for (const cid of compareIds) {
          fetchBiblePassage(query, cid, bibleApiKey)
            .then(r => setBibleBrowserCompareResults(prev => ({ ...prev, [cid]: r })))
            .catch(() => setBibleBrowserCompareResults(prev => ({ ...prev, [cid]: null })))
            .finally(() => setBibleBrowserCompareLoadingSet(prev => { const s = new Set(prev); s.delete(cid); return s; }));
        }
      }
    } catch (err) {
      setBibleBrowserError(err instanceof Error ? err.message : "Passage not found");
    } finally {
      setBibleBrowserLoading(false);
    }
  }, [bibleApiKey]);

  // Expands the current (narrow) search result to its full chapter, keeping the
  // originally searched verse(s) highlighted — including in any translations
  // currently being compared side-by-side. One-directional — there's no way
  // back to the narrow result short of running a new search.
  const readFullChapter = useCallback(async () => {
    if (!bibleBrowserResult || bibleBrowserResult.verses.length === 0) return;
    const first = bibleBrowserResult.verses[0];
    const chapterRef = `${first.book_name} ${first.chapter}`;
    const searchedNums = new Set(bibleBrowserResult.verses.map(v => v.verse));
    const compareIds = bibleBrowserCompareIds;
    setBibleBrowserLoading(true);
    setBibleBrowserError(null);
    try {
      const chapterResult = await fetchBiblePassage(chapterRef, scriptureTranslation, bibleApiKey);
      setBibleBrowserResult(chapterResult);
      setBibleBrowserHighlightedVerseNums(searchedNums);
      if (compareIds.length) {
        setBibleBrowserCompareResults({});
        setBibleBrowserCompareLoadingSet(new Set(compareIds));
        for (const cid of compareIds) {
          fetchBiblePassage(chapterRef, cid, bibleApiKey)
            .then(r => setBibleBrowserCompareResults(prev => ({ ...prev, [cid]: r })))
            .catch(() => setBibleBrowserCompareResults(prev => ({ ...prev, [cid]: null })))
            .finally(() => setBibleBrowserCompareLoadingSet(prev => { const s = new Set(prev); s.delete(cid); return s; }));
        }
      }
      setTimeout(() => {
        // Scroll to whatever's currently live — falling back to the first
        // searched verse if nothing is projected yet.
        const fallbackRef = `${first.book_name} ${first.chapter}:${first.verse}`;
        const targetRef = bibleBrowserProjectedRef ?? fallbackRef;
        const el = verseListRef.current?.querySelector<HTMLElement>(`[data-verse-ref="${CSS.escape(targetRef)}"]`)
          ?? verseListRef.current?.querySelector<HTMLElement>(`[data-verse-ref="${CSS.escape(fallbackRef)}"]`);
        el?.scrollIntoView({ behavior: "smooth", block: "center" });
        el?.focus();
      }, 50);
    } catch (err) {
      setBibleBrowserError(err instanceof Error ? err.message : "Failed to load chapter");
    } finally {
      setBibleBrowserLoading(false);
    }
  }, [bibleBrowserResult, scriptureTranslation, bibleApiKey, bibleBrowserProjectedRef, bibleBrowserCompareIds]);

  // Scrolls/focuses a specific verse number within the currently loaded chapter.
  // Pure navigation — same as arrow-key nav, doesn't project anything by itself.
  const jumpToVerse = useCallback(() => {
    const n = parseInt(jumpVerseInput, 10);
    if (!bibleBrowserResult || Number.isNaN(n)) return;
    const v = bibleBrowserResult.verses.find(v => v.verse === n);
    if (!v) return;
    const ref = `${v.book_name} ${v.chapter}:${v.verse}`;
    const el = verseListRef.current?.querySelector<HTMLElement>(`[data-verse-ref="${CSS.escape(ref)}"]`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    el?.focus();
    setJumpVerseInput("");
  }, [jumpVerseInput, bibleBrowserResult]);

  const projectBibleVerse = useCallback((verse: BibleApiVerse, reference: string, translationId?: string) => {
    const bg = defaultScriptureThemeBgRef.current ?? defaultThemeBg ?? undefined;
    let base = DEFAULT_THEME;
    if (defaultTheme?.settings) {
      try { base = { ...DEFAULT_THEME, ...JSON.parse(defaultTheme.settings) }; } catch {}
    }
    const translationLabel = translationId
      ? (availableTranslations.find(t => t.id === translationId)?.label ?? translationId.toUpperCase())
      : null;
    liveBibleVerseDataRef.current = { verse, reference, translationId };
    setBibleBrowserProjectedRef(reference);
    setBibleBrowserProjectedTranslation(translationId ?? null);
    setLiveBibleVerse({ text: verse.text.trim(), sectionLabel: translationLabel ? `${reference} ${translationLabel}` : reference, bg: bg ?? undefined });
    if (translationId) {
      const label = translationLabel ?? translationId.toUpperCase();
      setRecentScriptures(prev => {
        const entry = { query: reference, translationId, translationLabel: label, reference };
        const updated = [entry, ...prev.filter(r => r.query !== reference || r.translationId !== translationId)].slice(0, 10);
        window.worshipsync.appState.set({ recentScriptures: updated }).catch(() => {});
        return updated;
      });
    }
    window.worshipsync.slide.blank(false);
    window.worshipsync.slide.logo(false);
    window.worshipsync.slide.show({
      lines: [verse.text.trim()],
      songTitle: reference,
      sectionLabel: translationLabel ? `${reference} ${translationLabel}` : reference,
      itemType: "scripture",
      slideIndex: 0,
      totalSlides: 1,
      lineupItemId: -1,
      backgroundPath: bg ?? null,
      theme: {
        fontFamily: base.fontFamily,
        fontSize: scriptureFontSize,
        fontWeight: base.fontWeight,
        textColor: base.textColor,
        textAlign: scriptureTextAlign,
        textPosition: base.textPosition,
        overlayOpacity: base.overlayOpacity,
        textShadowOpacity: base.textShadowOpacity,
        maxLinesPerSlide: base.maxLinesPerSlide,
        accentColor: base.accentColor,
        scriptureRefPosition,
      },
    });
    setIsBlank(false);
    setIsLogo(false);
  }, [defaultThemeBg, defaultTheme, availableTranslations, scriptureFontSize, scriptureTextAlign, scriptureRefPosition, setRecentScriptures]);

  // Extracted so both the desktop's own "+ Add translation" picker and PWA-driven
  // compare commands can trigger the same fetch-and-align-to-current-reference logic.
  const addCompareTranslation = useCallback((cid: string, label?: string) => {
    // A PWA-picked id may never have passed through this renderer's own
    // translation-list fetch (see seedTranslationLabel) — seed the label it
    // already correctly displayed there so the fetch below resolves a real
    // abbreviation instead of falling back to a raw id fragment.
    if (label) seedTranslationLabel(cid, label);
    setBibleBrowserCompareIds(prev => {
      if (!cid || prev.includes(cid)) return prev;
      const newIds = [...prev, cid];
      if (bibleBrowserResult) {
        // In chapter view (after Read Full Chapter), fetch the whole chapter for
        // the new comparison too — the original narrow query would return a
        // shorter, misaligned verse list.
        const first = bibleBrowserResult.verses[0];
        const ref = bibleBrowserHighlightedVerseNums.size > 0 && first
          ? `${first.book_name} ${first.chapter}`
          : bibleBrowserQuery;
        setBibleBrowserCompareLoadingSet(p => new Set([...p, cid]));
        fetchBiblePassage(ref, cid, bibleApiKey)
          .then(r => setBibleBrowserCompareResults(p => ({ ...p, [cid]: r })))
          .catch(() => setBibleBrowserCompareResults(p => ({ ...p, [cid]: null })))
          .finally(() => setBibleBrowserCompareLoadingSet(p => { const s = new Set(p); s.delete(cid); return s; }));
      }
      setTimeout(() => {
        if (!bibleBrowserProjectedRef) return;
        verseListRef.current?.querySelector<HTMLElement>(`[data-verse-ref="${CSS.escape(bibleBrowserProjectedRef)}"]`)?.focus();
      }, 0);
      return newIds;
    });
  }, [bibleBrowserResult, bibleBrowserHighlightedVerseNums, bibleBrowserQuery, bibleApiKey, bibleBrowserProjectedRef]);

  const removeCompareTranslation = useCallback((cid: string) => {
    setBibleBrowserCompareIds(prev => prev.filter(x => x !== cid));
    setBibleBrowserCompareResults(prev => { const n = { ...prev }; delete n[cid]; return n; });
    setBibleBrowserCompareLoadingSet(prev => { const s = new Set(prev); s.delete(cid); return s; });
    setTimeout(() => {
      if (!bibleBrowserProjectedRef) return;
      verseListRef.current?.querySelector<HTMLElement>(`[data-verse-ref="${CSS.escape(bibleBrowserProjectedRef)}"]`)?.focus();
    }, 0);
  }, [bibleBrowserProjectedRef]);

  const handleSplitterMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    const container = centerPanelRef.current;
    if (!container) return;
    const onMove = (ev: MouseEvent) => {
      const rect = container.getBoundingClientRect();
      const pct = Math.max(20, Math.min(75, ((ev.clientY - rect.top) / rect.height) * 100));
      splitPctRef.current = pct;
      setSplitPct(pct);
    };
    const onUp = () => {
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      localStorage.setItem('presenter-split-pct', String(Math.round(splitPctRef.current)));
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    document.body.style.cursor = 'row-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, []);

  const handleSplitterDblClick = useCallback(() => {
    setSplitPct(SPLIT_DEFAULT);
    splitPctRef.current = SPLIT_DEFAULT;
    localStorage.setItem('presenter-split-pct', String(SPLIT_DEFAULT));
  }, []);

  // True once appState confirms the operator has explicitly saved a font size override.
  // Used to prevent the default theme from overwriting an intentional operator choice.
  const fontSizeExplicitRef = useRef(false);
  const countdownIntervalRef = useRef<ReturnType<typeof setInterval> | null>(
    null,
  );

  // Stage display status
  const [stageRunning, setStageRunning] = useState(false);
  const [stagePort, setStagePort] = useState(4040);
  const [stageClients, setStageClients] = useState(0);

  // Live runtime timer
  const liveStartRef = useRef<number>(0);
  const [liveRuntime, setLiveRuntime] = useState("00:00:00");

  // ── Load ─────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (selectedService) loadLineup(selectedService.id);

    // Load displays + appState together so saved routing can be restored.
    // Saved IDs are always honoured even if the display isn't connected yet —
    // we never overwrite the preference just because a screen is absent at launch.
    Promise.all([
      window.worshipsync.window.getDisplays(),
      window.worshipsync.appState.get().catch(() => ({} as Record<string, unknown>)),
    ]).then(([d, state]) => {
      setDisplays(d);
      const fallback = d.find((x) => !x.isPrimary)?.id ?? d[0]?.id;
      const savedMain = typeof state.outputDisplayId === 'number' ? state.outputDisplayId : fallback;
      const savedConf = typeof state.confidenceDisplayId === 'number' ? state.confidenceDisplayId : fallback;
      // Use saved preference as-is; the select will show a "not connected" placeholder
      // if the display isn't available yet.
      setSelectedDisplayId(savedMain);
      setSelectedConfidenceDisplayId(savedConf);
      // Restore service time settings
      if (state.serviceTime)        setServiceTime(state.serviceTime as string);
      if (state.serviceTimezone)    setServiceTimezone(state.serviceTimezone as string);
      if (state.serviceSchedules)   setServiceSchedules(state.serviceSchedules as any);
      if (state.projectionFontSize) {
        fontSizeExplicitRef.current = true;
        setProjectionFontSize(state.projectionFontSize as number);
      }
      if (state.scriptureFontSize)    setScriptureFontSize(state.scriptureFontSize as number);
      if (state.scriptureTextAlign)   setScriptureTextAlign(state.scriptureTextAlign as 'left' | 'center');
      if (state.scriptureRefPosition) setScriptureRefPosition(state.scriptureRefPosition as typeof scriptureRefPosition);
    });

    window.worshipsync.themes.getDefault().then((t: any) => {
      setDefaultTheme(t);
      if (t?.settings) {
        try {
          const s = JSON.parse(t.settings);
          setDefaultThemeBg(s.backgroundPath ?? null);
          defaultScriptureThemeBgRef.current = s.scriptureBackgroundPath ?? null;
          defaultAnnouncementThemeBgRef.current = s.announcementBackgroundPath ?? null;
          // Seed projectionFontSize from the Themes screen default if the operator
          // hasn't saved an explicit override via the output bar.
          if (!fontSizeExplicitRef.current && typeof s.fontSize === 'number') {
            setProjectionFontSize(s.fontSize);
          }
        } catch {}
      }
    });

    const cleanupDisplays = window.worshipsync.window.onDisplaysChanged((d) => {
      setDisplays(d);
      // If the preferred display reconnects, the "Disconnected" badge disappears automatically
      // because `selectedDisplayId` still holds the saved ID. If the preferred display
      // disconnects, we move the Electron window to a fallback for the session but do NOT
      // overwrite the saved preference in appState — the operator's routing intent is preserved.
      setSelectedDisplayId((prev) => {
        if (prev !== undefined && d.find((x) => x.id === prev)) return prev;
        const fallback = d.find((x) => !x.isPrimary)?.id ?? d[0]?.id;
        if (fallback !== undefined) {
          // Move the window for this session only — do NOT save fallback to appState
          window.worshipsync.window.moveProjection?.(fallback);
        }
        // Keep showing the saved (disconnected) ID so the badge is visible and the
        // preference is not lost. Return prev so we don't update state at all.
        return prev;
      });
      setSelectedConfidenceDisplayId((prev) => {
        if (prev !== undefined && d.find((x) => x.id === prev)) return prev;
        const fallback = d.find((x) => !x.isPrimary)?.id ?? d[0]?.id;
        if (fallback !== undefined) {
          // Move confidence monitor for this session only — do NOT save fallback to appState
          window.worshipsync.confidence.isOpen().then((open) => {
            if (open) window.worshipsync.confidence.move?.(fallback);
          }).catch(() => {});
        }
        return prev;
      });
    });

    // Check if confidence window is already open (e.g. survived a navigation)
    window.worshipsync.confidence.isOpen().then((open) => setConfidenceOpen(open)).catch(() => {});

    const cleanupConfidence = window.worshipsync.confidence.onClosed(() => {
      setConfidenceOpen(false);
    });
    // Sync state when the window is opened externally (e.g. from Settings).
    // Optional-chained in case the preload hasn't reloaded yet after an update.
    const cleanupConfidenceOpened = (window.worshipsync.confidence as any).onOpened?.(() => {
      setConfidenceOpen(true);
    }) as (() => void) | undefined;

    return () => {
      cleanupDisplays();
      cleanupConfidence();
      cleanupConfidenceOpened?.();
    };
  }, []);

  // ── Stage Presentation Mode: fetch current state on mount, then stay in sync
  // with every future change regardless of source (this window's own buttons,
  // another PWA Controller, or automatic per-item routing). ──────────────────
  useEffect(() => {
    window.worshipsync.display?.getState?.().then(setDisplayState).catch(() => {});
    const cleanup = window.worshipsync.display?.onStateChanged?.((state) => setDisplayState(state));
    return () => cleanup?.();
  }, []);

  // ── Sync settings changes from SettingsScreen in real time ───────────────
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<Record<string, any>>).detail
      if (detail.scriptureFontSize   !== undefined) setScriptureFontSize(detail.scriptureFontSize as number)
      if (detail.scriptureTextAlign  !== undefined) setScriptureTextAlign(detail.scriptureTextAlign as 'left' | 'center')
      if (detail.scriptureRefPosition !== undefined) setScriptureRefPosition(detail.scriptureRefPosition as 'top' | 'bottom-right' | 'bottom-center' | 'hidden')
      if (detail.projectionFontSize  !== undefined) setProjectionFontSize(detail.projectionFontSize as number)
    }
    window.addEventListener('worshipsync:settings-change', handler)
    return () => window.removeEventListener('worshipsync:settings-change', handler)
  }, [])

  // ── Stage display status polling ─────────────────────────────────────────
  useEffect(() => {
    const poll = () => {
      window.worshipsync.stageDisplay.getStatus().then((s: { running: boolean; port: number; clients: number }) => {
        setStageRunning(s.running)
        setStagePort(s.port)
        setStageClients(s.clients)
      }).catch(() => {})
    }
    poll()
    const id = setInterval(poll, 3000)
    return () => clearInterval(id)
  }, [])

  // ── Build live songs ─────────────────────────────────────────────────────
  useEffect(() => {
    const built: LiveSong[] = lineup.map((item) => {
      if (item.itemType === "section") {
        return {
          lineupItemId: item.id,
          itemType: "section" as const,
          songId: 0,
          title: item.title ?? "Section",
          artist: "",
          key: null,
          ccliNumber: null,
          backgroundPath: null,
          mediaPath: null,
          themeId: null,
          styleOverrides: null,
          notes: null,
          itemStyle: null,
          imageScaleMode: null,
          mediaCollection: null,
          musicPlayerDir: null,
          customText: null,
          displayRouting: item.displayRouting ?? null,
          slides: [],
        };
      }
      if (item.itemType === "countdown") {
        return {
          lineupItemId: item.id,
          itemType: "countdown" as const,
          songId: 0,
          title: "Countdown Timer",
          artist: "",
          key: null,
          ccliNumber: null,
          backgroundPath: null,
          mediaPath: null,
          themeId: null,
          styleOverrides: null,
          notes: item.notes ?? null,
          itemStyle: null,
          imageScaleMode: null,
          mediaCollection: null,
          musicPlayerDir: null,
          customText: null,
          displayRouting: item.displayRouting ?? null,
          slides: [],
        };
      }

      if (item.itemType === "bible") {
        return {
          lineupItemId: item.id,
          itemType: "bible" as const,
          songId: 0,
          title: "Bible Browser",
          artist: "",
          key: null,
          ccliNumber: null,
          backgroundPath: null,
          mediaPath: null,
          themeId: null,
          styleOverrides: null,
          notes: item.notes ?? null,
          itemStyle: null,
          imageScaleMode: null,
          mediaCollection: null,
          musicPlayerDir: null,
          customText: null,
          displayRouting: item.displayRouting ?? null,
          slides: [],
        };
      }

      // First-class scripture items — build slides from parsed verses
      if (item.itemType === "scripture") {
        let verses: { label: string; text: string }[] = [];
        try { verses = JSON.parse(item.scriptureRef ?? "{}").verses ?? []; } catch {}
        let globalIdx = 0;
        const toTitleCase = (s: string) => s.replace(/\b\w/g, c => c.toUpperCase())
        const scriptureSlides: Slide[] = verses.map(v => ({
          lines: [v.text],
          sectionLabel: toTitleCase(v.label),
          sectionType: "verse",
          sectionId: globalIdx,
          globalIndex: globalIdx++,
        }));
        scriptureSlides.push({ lines: [""], sectionLabel: "Blank", sectionType: "blank", sectionId: -1, globalIndex: globalIdx });
        return {
          lineupItemId: item.id,
          itemType: "scripture" as const,
          songId: 0,
          title: item.title ?? "Scripture",
          artist: "",
          key: null,
          ccliNumber: null,
          backgroundPath: item.overrideBackgroundPath ?? null,
          mediaPath: null,
          themeId: null,
          styleOverrides: null,
          notes: item.notes ?? null,
          itemStyle: null,
          imageScaleMode: null,
          mediaCollection: null,
          musicPlayerDir: null,
          customText: null,
          displayRouting: item.displayRouting ?? null,
          slides: scriptureSlides,
        };
      }

      // Announcement items — single slide built from structured event cards
      if (item.itemType === "announcement") {
        const cards = parseAnnouncementCards(item.scriptureRef)
        const lines = cards.length
          ? [item.title ?? '', ...cards.map(c =>
              [c.heading, [c.day, c.time].filter(Boolean).join(' '), c.location, c.description].filter(Boolean).join(' — ')
            )]
          : ['']
        const announcementSlides: Slide[] = cards.length ? [{
          lines, cards,
          sectionLabel: "Announcement",
          sectionType: "announcement",
          sectionId: 0,
          globalIndex: 0,
        }] : [];
        announcementSlides.push({ lines: [""], sectionLabel: "Blank", sectionType: "blank", sectionId: -1, globalIndex: announcementSlides.length });
        return {
          lineupItemId: item.id,
          itemType: "announcement" as const,
          songId: 0,
          title: item.title ?? "Announcement",
          artist: "",
          key: null,
          ccliNumber: null,
          backgroundPath: item.overrideBackgroundPath ?? null,
          mediaPath: null,
          themeId: null,
          styleOverrides: null,
          notes: item.notes ?? null,
          itemStyle: item.itemStyle ?? null,
          imageScaleMode: null,
          mediaCollection: null,
          musicPlayerDir: null,
          customText: null,
          displayRouting: item.displayRouting ?? null,
          slides: announcementSlides,
        };
      }

      // First-class media items — no slides
      if (item.itemType === "media") {
        return {
          lineupItemId: item.id,
          itemType: "media" as const,
          songId: 0,
          title: item.title ?? "Media",
          artist: "",
          key: null,
          ccliNumber: null,
          backgroundPath: null,
          mediaPath: item.mediaPath ?? null,
          themeId: null,
          styleOverrides: null,
          notes: item.notes ?? null,
          itemStyle: null,
          imageScaleMode: (item.imageScaleMode as 'cover' | 'contain' | 'stretch') ?? 'contain',
          mediaCollection: null,
          musicPlayerDir: null,
          customText: null,
          displayRouting: item.displayRouting ?? null,
          slides: [],
        };
      }

      // Media collection — an ordered set of images/videos that auto-advance
      if (item.itemType === "media_collection") {
        return {
          lineupItemId: item.id,
          itemType: "media_collection" as const,
          songId: 0,
          title: item.title ?? "Collection",
          artist: "",
          key: null,
          ccliNumber: null,
          backgroundPath: null,
          mediaPath: null,
          themeId: null,
          styleOverrides: null,
          notes: item.notes ?? null,
          itemStyle: null,
          imageScaleMode: null,
          mediaCollection: item.mediaCollection ?? null,
          musicPlayerDir: null,
          customText: null,
          displayRouting: item.displayRouting ?? null,
          slides: [],
        };
      }

      // Music player — scans a folder for audio files, no slides
      if (item.itemType === "music_player") {
        return {
          lineupItemId: item.id,
          itemType: "music_player" as const,
          songId: 0,
          title: item.title ?? "Music Player",
          artist: "",
          key: null,
          ccliNumber: null,
          backgroundPath: null,
          mediaPath: null,
          themeId: null,
          styleOverrides: null,
          notes: item.notes ?? null,
          itemStyle: null,
          imageScaleMode: null,
          mediaCollection: null,
          musicPlayerDir: item.musicPlayerDir ?? null,
          customText: null,
          displayRouting: item.displayRouting ?? null,
          slides: [],
        };
      }

      // Custom Text — ad-hoc, manually-authored slides (no library reference),
      // same shape as scripture: each slide is exactly what was typed, no
      // re-chunking, so editing one slide never touches the others.
      if (item.itemType === "custom_text") {
        const customSlidesData = parseCustomTextSlides(item.customText);
        let globalIdx = 0;
        const customTextSlides: Slide[] = customSlidesData.map(s => ({
          lines: s.text.split("\n"),
          sectionLabel: `Slide ${globalIdx + 1}`,
          sectionType: "verse",
          sectionId: globalIdx,
          globalIndex: globalIdx++,
        }));
        customTextSlides.push({ lines: [""], sectionLabel: "Blank", sectionType: "blank", sectionId: -1, globalIndex: globalIdx });
        return {
          lineupItemId: item.id,
          itemType: "custom_text" as const,
          songId: 0,
          title: item.title ?? "Custom Text",
          artist: "",
          key: null,
          ccliNumber: null,
          backgroundPath: item.overrideBackgroundPath ?? null,
          mediaPath: null,
          themeId: null,
          styleOverrides: null,
          notes: item.notes ?? null,
          itemStyle: item.itemStyle ?? null,
          imageScaleMode: null,
          mediaCollection: null,
          musicPlayerDir: null,
          customText: item.customText ?? null,
          displayRouting: item.displayRouting ?? null,
          slides: customTextSlides,
        };
      }

      // Skip items with missing song data
      if (!item.song) {
        return {
          lineupItemId: item.id,
          itemType: "song" as const,
          songId: 0,
          title: "Unknown",
          artist: "",
          key: null,
          ccliNumber: null,
          backgroundPath: null,
          mediaPath: null,
          themeId: null,
          styleOverrides: null,
          notes: item.notes ?? null,
          itemStyle: null,
          imageScaleMode: null,
          mediaCollection: null,
          musicPlayerDir: null,
          customText: null,
          displayRouting: item.displayRouting ?? null,
          slides: [],
        };
      }

      let filtered = item.song.sections;
      if (item.sectionOrder) {
        try {
          const ids: number[] = JSON.parse(item.sectionOrder);
          const reordered = ids.map(id => filtered.find(s => s.id === id)).filter(Boolean) as typeof filtered;
          if (reordered.length === filtered.length) filtered = reordered;
        } catch {}
      }

      let maxLines = DEFAULT_THEME.maxLinesPerSlide;
      if (defaultTheme?.settings) {
        try {
          const parsed = JSON.parse(defaultTheme.settings);
          if (parsed.maxLinesPerSlide) maxLines = parsed.maxLinesPerSlide;
        } catch {}
      }
      // Per-song override (set in Builder's style panel) takes priority over the theme default —
      // matches resolveTheme's merge order below, which is what the operator actually sees while editing.
      if (item.song.styleOverrides) {
        try {
          const parsed = JSON.parse(item.song.styleOverrides);
          if (parsed.maxLinesPerSlide) maxLines = parsed.maxLinesPerSlide;
        } catch {}
      }

      return {
        lineupItemId: item.id,
        itemType: "song" as const,
        songId: item.song.id,
        title: item.song.title,
        artist: item.song.artist ?? "",
        key: item.song.key ?? null,
        ccliNumber: item.song.ccliNumber ?? null,
        backgroundPath: item.overrideBackgroundPath ?? item.song.backgroundPath ?? null,
        mediaPath: null,
        themeId: item.song.themeId ?? null,
        styleOverrides: item.song.styleOverrides ?? null,
        notes: item.notes ?? null,
        itemStyle: null,
        imageScaleMode: null,
        mediaCollection: null,
        musicPlayerDir: null,
        customText: null,
        displayRouting: item.displayRouting ?? null,
        slides: buildSlidesForSong(filtered, maxLines),
      };
    });
    setLiveSongs(built);
  }, [lineup, defaultTheme]);


  // ── Theme + background resolution ────────────────────────────────────────
  const resolveTheme = useCallback(
    (song: LiveSong): ThemeStyle => {
      let base = DEFAULT_THEME;
      if (defaultTheme?.settings) {
        try { base = { ...DEFAULT_THEME, ...JSON.parse(defaultTheme.settings) }; } catch {}
      }
      if (song.styleOverrides) {
        try { base = { ...base, ...JSON.parse(song.styleOverrides) }; } catch {}
      }
      return base;
    },
    [defaultTheme],
  );

  const resolveBg = useCallback(
    (song: LiveSong): string | undefined => {
      if (song.backgroundPath) return song.backgroundPath;
      const isScripture = song.itemType === "scripture";
      const isAnnouncement = song.itemType === "announcement";
      if (isScripture && defaultScriptureThemeBgRef.current) return defaultScriptureThemeBgRef.current;
      if (isAnnouncement && defaultAnnouncementThemeBgRef.current) return defaultAnnouncementThemeBgRef.current;
      return defaultThemeBg ?? undefined;
    },
    [defaultThemeBg],
  );

  // Sync lineup + resolved bg/theme to PWA controller after every liveSongs/selection change.
  // Placed after resolveTheme/resolveBg so they are in scope.
  useEffect(() => {
    const items = liveSongs.map(s => ({
      id: s.lineupItemId,
      itemType: s.itemType,
      title: s.title,
      mediaPath: s.mediaPath,
      backgroundPath: resolveBg(s) ?? null,
      theme: (() => {
        const t = resolveTheme(s)
        return {
          ...t,
          // Match sendSlide logic: use display-calibrated size when theme uses the default
          fontSize: t.fontSize !== DEFAULT_THEME.fontSize ? t.fontSize : projectionFontSize,
        } as unknown as Record<string, unknown>
      })(),
      imageScaleMode: s.imageScaleMode ?? null,
      mediaSubtype: s.itemType === 'media'
        ? (/\.(mp4|webm|mov)$/i.test(s.mediaPath ?? '') ? 'video' as const
          : /\.(mp3|wav|ogg|m4a|aac|flac)$/i.test(s.mediaPath ?? '') ? 'audio' as const
          : 'image' as const)
        : null,
      musicPlayerTracks: s.itemType === 'music_player'
        ? (musicPlayerTrackCache[s.lineupItemId] ?? []).map(t => t.filename)
        : undefined,
      displayRouting: s.displayRouting ?? null,
      slides: s.slides.map((sl, idx) => ({
        idx,
        sectionLabel: sl.sectionLabel,
        sectionType: sl.sectionType,
        lines: sl.lines,
        ...(sl.cards ? { cards: sl.cards } : {}),
      })),
    }))
    window.worshipsync.pwa?.syncLineup?.(items, selectedSongIdx, selectedService?.date ?? null, serviceTime)
  }, [liveSongs, selectedSongIdx, resolveTheme, resolveBg, selectedService, serviceTime, projectionFontSize, musicPlayerTrackCache])

  // ── Media collection projection ──────────────────────────────────────────
  // Self-contained (looks up liveSongs fresh) so it can be called from the
  // sidebar tree for a collection that isn't the currently selected item,
  // not just from within the center-panel branch's own closure.
  const showCollectionItemAt = useCallback((songIdx: number, mediaIdx: number) => {
    const song = liveSongs[songIdx];
    if (!song || song.itemType !== "media_collection") return;
    const cfg = parseMediaCollection(song.mediaCollection);
    const p = cfg.items[mediaIdx];
    if (!p) return;
    const vid = /\.(mp4|webm|mov)$/i.test(p);
    window.worshipsync.slide.blank(false);
    window.worshipsync.slide.logo(false);
    window.worshipsync.slide.show({
      lines: [],
      // The playing file's name, not the collection's own title — matches how a
      // regular standalone video/audio item shows on the confidence monitor.
      songTitle: basenameOf(p),
      sectionLabel: "",
      itemType: "media",
      slideIndex: mediaIdx,
      totalSlides: cfg.items.length,
      lineupItemId: song.lineupItemId,
      backgroundPath: p,
      theme: {
        fontFamily: DEFAULT_THEME.fontFamily,
        fontSize: DEFAULT_THEME.fontSize,
        fontWeight: DEFAULT_THEME.fontWeight,
        textColor: DEFAULT_THEME.textColor,
        textAlign: DEFAULT_THEME.textAlign,
        textPosition: DEFAULT_THEME.textPosition,
        overlayOpacity: 0,
        textShadowOpacity: 0,
        maxLinesPerSlide: DEFAULT_THEME.maxLinesPerSlide,
        backgroundScaleMode: "contain",
      },
    });
    if (vid) {
      // Pause any playing standalone audio before this video claims the audio pipeline
      if (_audio.el && !_audio.el.paused) {
        _audio.el.pause();
        _audio.ctx?.suspend();
        setAudioPlaying(false);
        if (audioTimerRef.current) { clearInterval(audioTimerRef.current); audioTimerRef.current = null; }
        stopViz();
      }
      window.worshipsync.slide.videoLoop(false);
      window.worshipsync.slide.videoControl("play");
      setVideoDuration(0);
      setVideoCurrentTime(0);
      setVideoPlaying(true);
      if (videoTimerRef.current) clearInterval(videoTimerRef.current);
      videoTimerRef.current = setInterval(() => setVideoCurrentTime(videoPreviewRef.current?.currentTime ?? 0), 250);
    } else {
      if (videoTimerRef.current) { clearInterval(videoTimerRef.current); videoTimerRef.current = null; }
      setVideoPlaying(false);
    }
    setSelectedSongIdx(songIdx);
    setIsBlank(false);
    setIsLogo(false);
    setActiveSlideIdx(0);
    liveItemIdxRef.current = songIdx;
    liveSlideIdxRef.current = 0;
    setMediaCollectionIndex(mediaIdx);
    mediaCollectionIndexRef.current = mediaIdx;
    liveMediaCollectionIndexRef.current = mediaIdx;
    setLiveMediaCollectionBg(p);
  }, [liveSongs]);

  // Select/preview a collection item without projecting it — matches how
  // selecting a standalone video/image item just shows it, and requires an
  // explicit Play action to actually go live.
  const previewCollectionItem = useCallback((songIdx: number, mediaIdx: number) => {
    suppressCollectionResetRef.current = true;
    setSelectedSongIdx(songIdx);
    setMediaCollectionIndex(mediaIdx);
    mediaCollectionIndexRef.current = mediaIdx;
  }, []);

  // ── Slide projection ─────────────────────────────────────────────────────
  const sendSlide = useCallback(
    (songIdx: number, slideIdx: number) => {
      const song = liveSongs[songIdx];
      if (!song) return;
      const slide = song.slides[slideIdx];
      if (!slide) return;
      const baseTheme = resolveTheme(song);
      const itemStyleOverride = song.itemStyle ? (() => { try { return JSON.parse(song.itemStyle); } catch { return {}; } })() : {};
      const theme = { ...baseTheme, ...itemStyleOverride };
      const bg = resolveBg(song);
      setSelectedSongIdx(songIdx);
      setActiveSlideIdx(slideIdx);
      setIsBlank(false);
      setIsLogo(false);
      setIsTextCleared(false);
      setLiveBibleVerse(null);
      setLiveMediaCollectionBg(undefined);
      if (countdownRunningRef.current) {
        setCountdownRunning(false);
        if (countdownIntervalRef.current) {
          clearInterval(countdownIntervalRef.current);
          countdownIntervalRef.current = null;
        }
      }
      // Record what's actually live so Run-of-Show navigation can restore it
      liveItemIdxRef.current  = songIdx;
      liveSlideIdxRef.current = slideIdx;

      // Compute next slide for stage display / confidence monitor.
      // Skip terminal blank slides so the "next" preview is always real content.
      let nextLines: string[] | undefined;
      let nextSectionLabel: string | undefined;
      let nextItemType: string | undefined;
      const isRealSlide = (s: { sectionType: string; lines: string[] }) =>
        s.sectionType !== "blank" && s.lines.filter(Boolean).length > 0;
      const nextSlideInSong = song.slides.slice(slideIdx + 1).find(isRealSlide);
      if (nextSlideInSong) {
        nextLines = nextSlideInSong.lines;
        nextSectionLabel = nextSlideInSong.sectionLabel;
        nextItemType = song.itemType;
      }
      if (!nextLines) {
        // Cross-item: skip items with no real content (e.g. empty notes, section dividers)
        for (let k = songIdx + 1; k < liveSongs.length; k++) {
          const firstReal = liveSongs[k].slides.find(isRealSlide);
          if (firstReal) {
            nextLines = firstReal.lines;
            nextSectionLabel = `${liveSongs[k].title} \u2014 ${firstReal.sectionLabel}`;
            nextItemType = liveSongs[k].itemType;
            break;
          }
        }
      }

      if (slide.sectionType === "blank") {
        window.worshipsync.slide.blank(true, { lineupItemId: song.lineupItemId, slideIndex: slide.globalIndex });
        // Keep the stage display "next" section current even while the screen is blank
        if (nextLines?.length) {
          window.worshipsync.slide.stageNext({
            nextLines,
            nextSectionLabel: nextSectionLabel ?? "",
            nextItemType,
          });
        }
        setIsBlank(true);
      } else {
        window.worshipsync.slide.blank(false);
        window.worshipsync.slide.logo(false);
        window.worshipsync.slide.show({
          lines: slide.lines,
          songTitle: song.title,
          artist: song.artist,
          sectionLabel: slide.sectionLabel,
          sectionType: slide.sectionType,
          itemType: song.itemType,
          slideIndex: slide.globalIndex,
          totalSlides: song.slides.length,
          lineupItemId: song.lineupItemId,
          backgroundPath: bg,
          nextLines,
          nextSectionLabel,
          nextItemType,
          announcementCards: slide.cards,
          theme: {
            fontFamily: theme.fontFamily,
            fontSize: song.itemType === 'scripture'
              ? scriptureFontSize
              : (theme.fontSize !== DEFAULT_THEME.fontSize ? theme.fontSize : projectionFontSize),
            fontWeight: theme.fontWeight,
            textColor: theme.textColor,
            textAlign: song.itemType === 'scripture' ? scriptureTextAlign : theme.textAlign,
            textPosition: theme.textPosition,
            overlayOpacity: theme.overlayOpacity,
            textShadowOpacity: theme.textShadowOpacity,
            maxLinesPerSlide: theme.maxLinesPerSlide,
            accentColor: theme.accentColor,
            ...(song.itemType === 'scripture' ? { scriptureRefPosition } : {}),
          },
        });
        // Explicitly broadcast next lines so the confidence monitor receives them
        // via its dedicated stageNext listener (belt-and-suspenders alongside the payload)
        window.worshipsync.slide.stageNext({
          nextLines: nextLines ?? [],
          nextSectionLabel: nextSectionLabel ?? "",
          nextItemType,
        });
      }
    },
    [liveSongs, resolveTheme, resolveBg, projectionFontSize, scriptureFontSize, scriptureTextAlign, scriptureRefPosition],
  );

  // Refs that always hold the latest projection state — used inside the
  // projection:ready callback so display moves restore the correct content.
  const countdownRunningRef = useRef(countdownRunning);
  countdownRunningRef.current = countdownRunning;
  const startCountdownRef = useRef<(() => void) | null>(null);
  const stopCountdownRef  = useRef<(() => void) | null>(null);
  const isBlankRef = useRef(isBlank);
  isBlankRef.current = isBlank;
  const videoPlayingRef = useRef(videoPlaying);
  videoPlayingRef.current = videoPlaying;
  const isLogoRef = useRef(isLogo);
  isLogoRef.current = isLogo;
  const activeSlideIdxRef = useRef(activeSlideIdx);
  activeSlideIdxRef.current = activeSlideIdx;
  const selectedSongIdxRef = useRef(selectedSongIdx);
  selectedSongIdxRef.current = selectedSongIdx;

  // ── Controls ─────────────────────────────────────────────────────────────
  const clearAll = useCallback(() => {
    window.worshipsync.slide.blank(true);
    setIsBlank(true);
    setIsLogo(false);
    setIsTextCleared(false);
    setActiveSlideIdx(-1);
  }, []);
  const clearText = useCallback(() => {
    if (isTextCleared) {
      // Restore — re-send the active slide
      if (activeSlideIdx >= 0) sendSlide(selectedSongIdx, activeSlideIdx);
      setIsTextCleared(false);
      return;
    }
    const song = liveSongs[selectedSongIdx];
    if (!song) {
      window.worshipsync.slide.blank(true);
      setIsBlank(true);
      return;
    }
    const currentSlide = song.slides[activeSlideIdx];
    // Blank-type slides have no text to clear — blank the screen instead
    if (currentSlide?.sectionType === "blank") {
      window.worshipsync.slide.blank(true);
      setIsBlank(true);
      return;
    }
    const theme = resolveTheme(song);
    const bg = resolveBg(song);
    window.worshipsync.slide.blank(false);
    window.worshipsync.slide.logo(false);
    window.worshipsync.slide.show({
      lines: [],
      songTitle: song.title,
      artist: song.artist,
      sectionLabel: "",
      slideIndex: currentSlide?.globalIndex ?? 0,
      totalSlides: song.slides.length,
      backgroundPath: bg,
      theme: {
        fontFamily: theme.fontFamily,
        fontSize: theme.fontSize !== DEFAULT_THEME.fontSize ? theme.fontSize : projectionFontSize,
        fontWeight: theme.fontWeight,
        textColor: theme.textColor,
        textAlign: theme.textAlign,
        textPosition: theme.textPosition,
        overlayOpacity: theme.overlayOpacity,
        textShadowOpacity: theme.textShadowOpacity,
        maxLinesPerSlide: theme.maxLinesPerSlide,
      },
    });
    setIsBlank(false);
    setIsLogo(false);
    setIsTextCleared(true);
  }, [isTextCleared, activeSlideIdx, selectedSongIdx, liveSongs, sendSlide, resolveTheme, resolveBg, projectionFontSize]);
  const toBlack = useCallback(() => {
    window.worshipsync.slide.blank(true);
    setIsBlank(true);
    setIsLogo(false);
    setIsTextCleared(false);
  }, []);
  const showLogo = useCallback(() => {
    window.worshipsync.slide.logo(true);
    setIsBlank(false);
    setIsLogo(true);
    setIsTextCleared(false);
  }, []);

  // Auto-project first slide after scripture quick-add
  useEffect(() => {
    if (!autoProjectRef.current) return
    const song = liveSongs[selectedSongIdx]
    if (song?.itemType === 'scripture' && song.slides?.length > 0) {
      autoProjectRef.current = false
      sendSlide(selectedSongIdx, 0)
    }
  }, [selectedSongIdx, liveSongs, sendSlide])

  // Re-send the live slide whenever scripture or song display settings change
  // so the projection updates immediately without needing to click the slide again.
  useEffect(() => {
    // Bible browser verses bypass the lineup slide system — re-project using stored ref
    if (liveBibleVerseDataRef.current) {
      const { verse, reference, translationId } = liveBibleVerseDataRef.current
      projectBibleVerse(verse, reference, translationId)
      return
    }
    // Lineup items: re-send via sendSlide
    const liveIdx  = liveItemIdxRef.current
    const slideIdx = liveSlideIdxRef.current
    if (liveIdx < 0 || slideIdx < 0) return
    const song = liveSongs[liveIdx]
    if (song) sendSlide(liveIdx, slideIdx)
  }, [scriptureFontSize, scriptureTextAlign, scriptureRefPosition, projectionFontSize, liveSongs, sendSlide, projectBibleVerse])

  const jumpToItem = useCallback((idx: number) => {
    const item = liveSongs[idx];
    if (!item) return;
    // Items without slides (countdown, media, etc.) just select via state
    if (!item.slides || item.slides.length === 0) {
      setSelectedSongIdx(idx);
      setActiveSlideIdx(-1);
    } else {
      sendSlide(idx, 0);
    }
  }, [liveSongs, sendSlide]);

  // ── Audio viz (component-level so they survive song switches / remounts) ───
  const stopViz = useCallback(() => {
    if (vizFrameRef.current) { cancelAnimationFrame(vizFrameRef.current); vizFrameRef.current = null; }
    setWaveformBars(new Array(64).fill(0));
  }, []);

  const startViz = useCallback(() => {
    if (!analyserRef.current) return;
    const analyser = analyserRef.current;
    const data = new Uint8Array(analyser.frequencyBinCount);
    const tick = () => {
      analyser.getByteFrequencyData(data);
      setWaveformBars(Array.from({ length: 64 }, (_, ii) => {
        const idx = Math.floor((ii / 64) * data.length);
        return data[idx] / 255;
      }));
      vizFrameRef.current = requestAnimationFrame(tick);
    };
    vizFrameRef.current = requestAnimationFrame(tick);
  }, []);

  const goNextSong = useCallback(() => {
    // Skip section headers when navigating
    let next = selectedSongIdx + 1;
    while (next < liveSongs.length && liveSongs[next]?.itemType === "section") next++;
    if (next < liveSongs.length) jumpToItem(next);
  }, [selectedSongIdx, liveSongs, jumpToItem]);

  const goPrevSong = useCallback(() => {
    let prev = selectedSongIdx - 1;
    while (prev >= 0 && liveSongs[prev]?.itemType === "section") prev--;
    if (prev >= 0) jumpToItem(prev);
  }, [selectedSongIdx, liveSongs, jumpToItem]);

  const goPrevSlide = useCallback(() => {
    const prev = activeSlideIdx - 1;
    if (prev >= 0) sendSlide(selectedSongIdx, prev);
  }, [activeSlideIdx, selectedSongIdx, sendSlide]);

  const goNextSlide = useCallback(() => {
    const song = liveSongs[selectedSongIdx];
    if (!song) return;
    const next = activeSlideIdx + 1;
    if (next < song.slides.length) sendSlide(selectedSongIdx, next);
    else goNextSong();
  }, [activeSlideIdx, selectedSongIdx, liveSongs, sendSlide, goNextSong]);

  // Sync imgScaleMode toggle from the lineup item when the selected item changes.
  // Only updates UI state — liveImgScaleModeRef tracks what was last *projected*
  // and is only written in showImage().
  useEffect(() => {
    const song = liveSongs[selectedSongIdx];
    if (song?.itemType === "media") {
      setImgScaleMode(song.imageScaleMode ?? 'contain');
    }
  }, [selectedSongIdx, liveSongs]);

  const startLive = () => {
    window.worshipsync.window.openProjection(selectedDisplayId);
    onProjectionChange(true);
  };

  const endShow = () => {
    if (!confirmEndShow) {
      setConfirmEndShow(true);
      confirmEndTimer.current = setTimeout(() => setConfirmEndShow(false), 3000);
      return;
    }
    if (confirmEndTimer.current) clearTimeout(confirmEndTimer.current);
    setConfirmEndShow(false);
    // Stop video
    if (videoPreviewRef.current) { videoPreviewRef.current.pause(); videoPreviewRef.current.currentTime = 0; }
    if (videoTimerRef.current) { clearInterval(videoTimerRef.current); videoTimerRef.current = null; }
    setVideoPlaying(false); setVideoCurrentTime(0); setVideoDuration(0); setVideoLoop(false);
    // Stop audio and tear down singleton
    if (_audio.el) { _audio.el.pause(); _audio.el = null; }
    if (_audio.ctx) { _audio.ctx.close(); _audio.ctx = null; }
    _audio.analyser = null; _audio.path = null;
    audioRef.current = null; audioContextRef.current = null; analyserRef.current = null;
    if (audioTimerRef.current) { clearInterval(audioTimerRef.current); audioTimerRef.current = null; }
    stopViz();
    setAudioPlaying(false); setAudioCurrentTime(0); setAudioDuration(0);
    window.worshipsync.slide.blank(true);
    window.worshipsync.window.closeProjection();
    window.worshipsync.stageDisplay.sessionEnd().catch(() => {});
    onProjectionChange(false);
    onExitLive();
  };

  // ── Switcher callbacks ───────────────────────────────────────────────────
  const [pendingSwitch, setPendingSwitch] = useState<ServiceDate | null>(null);

  const openSwitcher = useCallback(async () => {
    const recent = await window.worshipsync.services.getRecent();
    setRecentServices(recent);
    setSwitcherSearch("");
    setSwitcherResults([]);
    setPendingSwitch(null);
    setShowSwitcher(true);
  }, []);

  const handleSwitcherSearch = useCallback((q: string) => {
    setSwitcherSearch(q);
    setPendingSwitch(null);
    if (switcherSearchTimer.current) clearTimeout(switcherSearchTimer.current);
    if (!q.trim()) {
      setSwitcherResults([]);
      return;
    }
    switcherSearchTimer.current = setTimeout(async () => {
      const results = await window.worshipsync.services.search(q);
      setSwitcherResults(results);
    }, 300);
  }, []);

  const requestSwitch = useCallback((svc: ServiceDate) => {
    if (svc.id === selectedService?.id) return;
    setPendingSwitch(svc);
  }, [selectedService]);

  const confirmSwitch = useCallback(async () => {
    if (!pendingSwitch) return;
    await selectService(pendingSwitch);
    setSelectedSongIdx(0);
    setActiveSlideIdx(-1);
    setShowSwitcher(false);
    setPendingSwitch(null);
  }, [pendingSwitch, selectService]);


  const refreshDefaultScriptureBg = async () => {
    const t = await window.worshipsync.themes.getDefault() as any;
    if (t?.settings) {
      try {
        const s = JSON.parse(t.settings);
        setDefaultTheme(t);
        setDefaultThemeBg(s.backgroundPath ?? null);
        defaultScriptureThemeBgRef.current = s.scriptureBackgroundPath ?? null;
        defaultAnnouncementThemeBgRef.current = s.announcementBackgroundPath ?? null;
        if (!fontSizeExplicitRef.current && typeof s.fontSize === 'number') {
          setProjectionFontSize(s.fontSize);
        }
      } catch {}
    }
  };

  const repositionAfterSection = async (sectionLineupItemId: number, prevLen: number) => {
    const fresh = useServiceStore.getState().lineup;
    if (fresh.length <= prevLen) return;
    // Find the section by its stable lineupItemId — immune to index drift
    const sectionIdx = fresh.slice(0, prevLen).findIndex(item => item.id === sectionLineupItemId);
    if (sectionIdx === -1) return;
    let insertAfterPos = sectionIdx;
    for (let j = sectionIdx + 1; j < prevLen; j++) {
      if (fresh[j].itemType === "section") break;
      insertAfterPos = j;
    }
    const newIds = fresh.slice(prevLen).map(item => item.id);
    const before  = fresh.slice(0, prevLen).map(item => item.id);
    before.splice(insertAfterPos + 1, 0, ...newIds);
    await reorderLineup(before);
  };

  const handleLibraryAdd = async (songIds: number[]) => {
    const prevLen = useServiceStore.getState().lineup.length;
    for (const id of songIds) await addSongToLineup(id);
    let selectIdx = prevLen;
    if (insertAfterSectionId !== null) {
      const firstNewItemId = useServiceStore.getState().lineup[prevLen]?.id
      await repositionAfterSection(insertAfterSectionId, prevLen);
      if (firstNewItemId !== undefined) {
        const newPos = useServiceStore.getState().lineup.findIndex(item => item.id === firstNewItemId)
        if (newPos >= 0) selectIdx = newPos
      }
    }
    setSelectedSongIdx(selectIdx);
  };

  const handleAddMedia = async (path: string) => {
    const filename = basenameOf(path) || "Media";
    const isVideo = /\.(mp4|webm|mov)$/i.test(path);
    const isAudio = /\.(mp3|wav|ogg|m4a|aac|flac)$/i.test(path);
    const label = isVideo ? "Video" : isAudio ? "Audio" : "Image";
    const prevLen = useServiceStore.getState().lineup.length;
    await addMediaToLineup({ title: `${label}: ${filename}`, mediaPath: path });
    if (insertAfterSectionId !== null) await repositionAfterSection(insertAfterSectionId, prevLen);
  };

  // Appends already-uploaded (or newly picked) media to an existing
  // collection's items, instead of creating a new lineup entry.
  const appendToMediaCollection = (lineupItemId: number, paths: string[]) => {
    const target = liveSongs.find(s => s.lineupItemId === lineupItemId);
    const cfg = parseMediaCollection(target?.mediaCollection);
    const filtered = paths.filter(p => !/\.(mp3|wav|ogg|m4a|aac|flac)$/i.test(p));
    if (filtered.length > 0) setMediaCollectionConfig(lineupItemId, { items: [...cfg.items, ...filtered] });
  };

  // ── Background picker ────────────────────────────────────────────────────
  const handleBackgroundSelect = useCallback(async (bg: string | null) => {
    const song = liveSongs[selectedSongIdx];
    if (!song) return;
    // Apply immediately to the live session
    setLiveSongs(prev => prev.map((s, i) =>
      i === selectedSongIdx ? { ...s, backgroundPath: bg } : s
    ));
    if (song.itemType !== 'song') {
      // Non-song items (scripture, announcement, custom text, …) have no real
      // songId to save to — they always save directly to the lineup item, no
      // "session only vs. song library" choice to offer.
      await window.worshipsync.lineup.setOverrideBg(song.lineupItemId, bg);
      if (selectedService) await loadLineup(selectedService.id);
      setShowBgPicker(false);
    } else {
      setPendingBgSave({ songId: song.songId, lineupItemId: song.lineupItemId, itemType: song.itemType, path: bg });
    }
  }, [liveSongs, selectedSongIdx, selectedService, loadLineup]);

  const handleSaveBg = useCallback(async () => {
    if (!pendingBgSave) return;
    setSavingBg(true);
    try {
      await window.worshipsync.backgrounds.setBackground(pendingBgSave.songId, pendingBgSave.path);
      setPendingBgSave(null);
      setShowBgPicker(false);
    } finally {
      setSavingBg(false);
    }
  }, [pendingBgSave]);

  // ── Edit lyrics ──────────────────────────────────────────────────────────
  const handleOpenEditLyrics = useCallback(async () => {
    const song = liveSongs[selectedSongIdx];
    if (!song) return;
    const full = await window.worshipsync.songs.getById(song.songId);
    if (!full) return;
    const raw = full.sections.map((s: { label: string; lyrics: string }) => `[${s.label}]\n${s.lyrics}`).join("\n\n");
    setEditLyricsInitial(raw);
    setShowEditLyrics(true);
  }, [liveSongs, selectedSongIdx]);

  const handleSaveLyrics = useCallback(async (lyrics: string) => {
    const song = liveSongs[selectedSongIdx];
    if (!song) return;
    const full = await window.worshipsync.songs.getById(song.songId);
    if (!full) return;
    // Parse sections from the edited text and upsert
    const sections: { type: string; label: string; lyrics: string; orderIndex: number }[] = [];
    const blocks = lyrics.split(/\n(?=\[)/);
    blocks.forEach((block, i) => {
      const match = block.match(/^\[([^\]]+)\]\n?([\s\S]*)$/);
      if (!match) return;
      const label = match[1].trim();
      const sectionLyrics = match[2].trimEnd();
      const existing = full.sections.find((s: { label: string; type: string }) => s.label === label);
      sections.push({ type: existing?.type ?? "verse", label, lyrics: sectionLyrics, orderIndex: i });
    });
    await window.worshipsync.songs.upsertSections(song.songId, sections);
    await loadLineup(selectedService!.id);
    setShowEditLyrics(false);
  }, [liveSongs, selectedSongIdx, selectedService, loadLineup]);

  // ── Countdown ───────────────────────────────────────────────────────────
  // Resolve the timezone for the current service: match day-of-week to a saved schedule,
  // fall back to the global serviceTimezone setting.
  const getEffectiveTz = useCallback(() => {
    if (selectedService?.date && serviceSchedules.length > 0) {
      const dow = new Date(selectedService.date + "T12:00:00").getDay();
      const match = serviceSchedules.find((s) => s.dayOfWeek === dow);
      if (match?.timezone) return match.timezone;
    }
    return serviceTimezone;
  }, [selectedService, serviceSchedules, serviceTimezone]);

  const getTargetTime = useCallback(() => {
    const tz = getEffectiveTz();
    const dateStr = selectedService?.date ?? new Date().toLocaleDateString("en-CA", { timeZone: tz });
    // Return a UTC ISO string (with Z suffix) so every consumer — projection window,
    // stage display, PWA browser — parses it unambiguously regardless of timezone.
    return new Date(`${dateStr}T${serviceTime}:00`).toISOString();
  }, [serviceTime, getEffectiveTz, selectedService]);

  // Restore whatever is currently active on a freshly created projection window.
  // Uses refs so the callback is stable but always sees current state.
  const restoreProjectionState = useCallback(() => {
    if (countdownRunningRef.current) {
      window.worshipsync.slide.logo(false);
      window.worshipsync.slide.countdown({ targetTime: getTargetTime(), running: true });
    } else if (isLogoRef.current) {
      window.worshipsync.slide.logo(true);
    } else if (activeSlideIdxRef.current >= 0 && !isBlankRef.current) {
      sendSlide(selectedSongIdxRef.current, activeSlideIdxRef.current);
    } else {
      window.worshipsync.slide.blank(true);
    }
  }, [getTargetTime, sendSlide]);

  // Keep a stable ref so the projection:ready listener always calls the latest
  // version without making it a reactive dep of the effect below.
  const restoreProjectionStateRef = useRef(restoreProjectionState);
  restoreProjectionStateRef.current = restoreProjectionState;

  // Sync presenter state when PWA controller projects a slide or changes output state
  useEffect(() => {
    const cleanup = window.worshipsync.pwa?.onStateUpdate?.((update) => {
      const u = update as { type: string; lineupIdx?: number; slideIdx?: number; isBlank?: boolean; isLogo?: boolean }
      if (u.type === 'slide' && u.lineupIdx !== undefined && u.slideIdx !== undefined) {
        setSelectedSongIdx(u.lineupIdx)
        setActiveSlideIdx(u.slideIdx)
        setIsBlank(false)
        setIsLogo(false)
        setIsTextCleared(false)
        if (countdownRunningRef.current) {
          setCountdownRunning(false)
          if (countdownIntervalRef.current) {
            clearInterval(countdownIntervalRef.current)
            countdownIntervalRef.current = null
          }
        }
        liveItemIdxRef.current  = u.lineupIdx
        liveSlideIdxRef.current = u.slideIdx
      } else if (u.type === 'blank') {
        setIsBlank(Boolean(u.isBlank))
        if (u.isBlank) setIsLogo(false)
        // Navigating onto the synthetic terminal "blank" slide carries its position —
        // keep the slide grid's "LIVE" highlight in sync so it doesn't stay stuck on
        // the previous (last lyrics) slide.
        if (u.lineupIdx !== undefined && u.slideIdx !== undefined) {
          setSelectedSongIdx(u.lineupIdx)
          setActiveSlideIdx(u.slideIdx)
          setIsTextCleared(false)
          if (countdownRunningRef.current) {
            setCountdownRunning(false)
            if (countdownIntervalRef.current) {
              clearInterval(countdownIntervalRef.current)
              countdownIntervalRef.current = null
            }
          }
          liveItemIdxRef.current  = u.lineupIdx
          liveSlideIdxRef.current = u.slideIdx
        }
      } else if (u.type === 'logo') {
        setIsLogo(Boolean(u.isLogo))
        if (u.isLogo) setIsBlank(false)
      }
    })
    return () => cleanup?.()
  }, [])

  // Handle audio play/pause commands from PWA controller
  useEffect(() => {
    const cleanup = window.worshipsync.pwa?.onAudioCmd?.((data) => {
      const { action, lineupItemId, trackName } = data as { action: string; lineupItemId: number; trackName?: string }
      const idx = liveSongs.findIndex(s => s.lineupItemId === lineupItemId)
      if (action === 'audio-play') {
        if (triggerAudioPlayRef.current && idx === selectedSongIdxRef.current) {
          // Panel already rendered — call directly
          triggerAudioPlayRef.current()
        } else {
          // Navigate to item first, then auto-play after render
          if (idx !== -1) setSelectedSongIdx(idx)
          pendingAudioPlayRef.current = lineupItemId
        }
      } else if (action === 'audio-pause') {
        triggerAudioPauseRef.current?.()
      } else if (action === 'audio-stop') {
        triggerAudioPauseRef.current?.()
        if (audioRef.current) { audioRef.current.currentTime = 0; setAudioCurrentTime(0); }
      } else if (action === 'audio-select' && trackName) {
        // Resolve against the all-items track cache (not scannedSongs, which only
        // reflects whichever item is currently open here) so this works even for
        // a music_player item the operator hasn't opened on this screen yet.
        const cached = musicPlayerTrackCacheRef.current[lineupItemId] ?? []
        const track = cached.find(t => t.filename === trackName)
        if (!track) return
        if (triggerAudioSelectRef.current && idx === selectedSongIdxRef.current) {
          // Panel already rendered — call directly
          triggerAudioSelectRef.current(track.path)
        } else {
          // Navigate to item first, then play the chosen track once it renders
          if (idx !== -1) setSelectedSongIdx(idx)
          pendingAudioSelectRef.current = { lineupItemId, path: track.path }
        }
      }
    })
    return () => cleanup?.()
  }, [liveSongs])

  // Execute pending auto-play after the audio item is selected and rendered
  useEffect(() => {
    if (pendingAudioPlayRef.current === null) return
    const song = liveSongs[selectedSongIdx]
    if (!song || song.lineupItemId !== pendingAudioPlayRef.current) return
    pendingAudioPlayRef.current = null
    requestAnimationFrame(() => triggerAudioPlayRef.current?.())
  }, [selectedSongIdx, liveSongs])

  // Execute a pending PWA track selection once its music_player item is selected and rendered
  useEffect(() => {
    if (!pendingAudioSelectRef.current) return
    const song = liveSongs[selectedSongIdx]
    if (!song || song.lineupItemId !== pendingAudioSelectRef.current.lineupItemId) return
    const { path } = pendingAudioSelectRef.current
    pendingAudioSelectRef.current = null
    requestAnimationFrame(() => triggerAudioSelectRef.current?.(path))
  }, [selectedSongIdx, liveSongs])

  // Handle countdown start/stop from PWA controller
  useEffect(() => {
    const cleanup = window.worshipsync.pwa?.onCountdownCmd?.((action: string) => {
      if (action === 'start' && !countdownRunningRef.current) startCountdownRef.current?.()
      else if (action === 'stop' && countdownRunningRef.current)  stopCountdownRef.current?.()
    })
    return () => cleanup?.()
  }, [])

  // Handle video play/pause commands from PWA controller
  useEffect(() => {
    const cleanup = window.worshipsync.pwa?.onVideoCmd?.((data) => {
      const { action, lineupItemId } = data as { action: string; lineupItemId: number }
      const idx = liveSongs.findIndex(s => s.lineupItemId === lineupItemId)
      if (action === 'video-play') {
        if (triggerVideoPlayRef.current && idx === selectedSongIdxRef.current) {
          const currentTime = videoPreviewRef.current?.currentTime ?? 0
          if (currentTime > 0.1 && triggerVideoResumeRef.current) {
            triggerVideoResumeRef.current()
          } else {
            triggerVideoPlayRef.current()
          }
        } else {
          if (idx !== -1) setSelectedSongIdx(idx)
          pendingVideoPlayRef.current = lineupItemId
        }
      } else if (action === 'video-pause') {
        triggerVideoPauseRef.current?.()
      } else if (action === 'video-stop') {
        triggerVideoPauseRef.current?.()
        if (videoPreviewRef.current) { videoPreviewRef.current.currentTime = 0; setVideoCurrentTime(0); }
        window.worshipsync.slide.blank(true); setIsBlank(true);
      }
    })
    return () => cleanup?.()
  }, [liveSongs])

  // Execute pending video auto-play after item is selected and rendered
  useEffect(() => {
    if (pendingVideoPlayRef.current === null) return
    const song = liveSongs[selectedSongIdx]
    if (!song || song.lineupItemId !== pendingVideoPlayRef.current) return
    pendingVideoPlayRef.current = null
    requestAnimationFrame(() => triggerVideoPlayRef.current?.())
  }, [selectedSongIdx, liveSongs])

  // Handle scripture projection from PWA controller
  useEffect(() => {
    const cleanup = window.worshipsync.pwa?.onProjectScripture?.((data: { text: string; reference: string; translationLabel: string }) => {
      const bg = defaultScriptureThemeBgRef.current ?? defaultThemeBg ?? undefined
      let theme = DEFAULT_THEME
      if (defaultTheme?.settings) {
        try { theme = { ...DEFAULT_THEME, ...JSON.parse(defaultTheme.settings) } } catch {}
      }
      window.worshipsync.slide.show({
        lines: [data.text],
        songTitle: data.reference.split(':')[0]?.trim() ?? data.reference,
        sectionLabel: `${data.reference} ${data.translationLabel}`,
        sectionType: 'verse',
        itemType: 'scripture',
        slideIndex: 0,
        totalSlides: 1,
        backgroundPath: bg,
        theme: { ...theme, fontSize: scriptureFontSize, maxLinesPerSlide: 1, textAlign: scriptureTextAlign, scriptureRefPosition },
      })
    })
    return () => cleanup?.()
  }, [defaultTheme, defaultThemeBg, scriptureFontSize, scriptureTextAlign, scriptureRefPosition])

  // Handle Bible Browser search/project commands from PWA controller. Unlike
  // audio/video, Bible Browser projection is already ad-hoc (lineupItemId -1,
  // bypasses lineup navigation entirely) — so these just drive the same shared
  // search state and project function the desktop's own UI uses, without ever
  // needing to switch the desktop's selection away from whatever it's showing.
  useEffect(() => {
    const cleanup = window.worshipsync.pwa?.onBibleBrowserCmd?.((data) => {
      if (data.action === 'search') {
        setScriptureTranslation(data.translationId)
        bibleBrowserSearch(data.query, data.translationId, bibleBrowserCompareIds)
      } else if (data.action === 'project') {
        if (!bibleBrowserResult) return
        // Omitted translationId (prev/next navigation) continues whatever's
        // currently live — same default projectBibleVerse's own nav bar uses.
        const tid = data.translationId ?? bibleBrowserProjectedTranslation ?? scriptureTranslation
        const idx = bibleBrowserResult.verses.findIndex(verse => verse.verse === data.verse)
        if (idx === -1) return
        const primary = bibleBrowserResult.verses[idx]
        const compareVerse = tid !== scriptureTranslation ? bibleBrowserCompareResults[tid]?.verses[idx] : undefined
        const v = compareVerse ?? primary
        projectBibleVerse(v, `${primary.book_name} ${primary.chapter}:${primary.verse}`, tid)
      } else if (data.action === 'read-chapter') {
        readFullChapter()
      } else if (data.action === 'compare') {
        if (data.compareAction === 'add') addCompareTranslation(data.translationId, data.label)
        else removeCompareTranslation(data.translationId)
      }
    })
    return () => cleanup?.()
  }, [
    bibleBrowserSearch, bibleBrowserResult, scriptureTranslation, projectBibleVerse,
    bibleBrowserCompareIds, bibleBrowserCompareResults, bibleBrowserProjectedTranslation,
    readFullChapter, addCompareTranslation, removeCompareTranslation,
  ])

  // Broadcast current Bible Browser state to PWA controller whenever it changes,
  // so a search or projection made from either device shows up on the other.
  useEffect(() => {
    const bibleItem = liveSongs.find(s => s.itemType === 'bible')
    if (!bibleItem) {
      window.worshipsync.pwa?.broadcastBibleBrowserState?.(null)
      return
    }
    window.worshipsync.pwa?.broadcastBibleBrowserState?.({
      lineupItemId: bibleItem.lineupItemId,
      query: bibleBrowserQuery,
      translationId: scriptureTranslation,
      translationLabel: availableTranslations.find(t => t.id === scriptureTranslation)?.label ?? scriptureTranslation.toUpperCase(),
      verses: bibleBrowserResult?.verses.map(v => ({ book_name: v.book_name, chapter: v.chapter, verse: v.verse, text: v.text })) ?? [],
      projectedRef: bibleBrowserProjectedRef,
      projectedTranslationId: bibleBrowserProjectedTranslation,
      highlightedVerseNums: [...bibleBrowserHighlightedVerseNums],
      compareIds: bibleBrowserCompareIds,
      compareResults: Object.fromEntries(
        Object.entries(bibleBrowserCompareResults).map(([cid, r]) => [
          cid,
          r ? {
            // Prefer the fetch's own resolved abbreviation (now correctly seeded
            // even for a PWA-picked id — see seedTranslationLabel) over
            // availableTranslations, whose ids can diverge from the PWA's own
            // independently-deduped list. Same <=10-char guard bibleResultToScriptureRef
            // uses, in case a free translation's translation_name is a full name instead.
            translationLabel: (r.translation_name && r.translation_name.length <= 10)
              ? r.translation_name.toUpperCase()
              : (availableTranslations.find(t => t.id === cid)?.label ?? cid.toUpperCase()),
            verses: r.verses.map(v => ({ book_name: v.book_name, chapter: v.chapter, verse: v.verse, text: v.text })),
          } : null,
        ])
      ),
      compareLoading: [...bibleBrowserCompareLoadingSet],
      recentScriptures,
      loading: bibleBrowserLoading,
      error: bibleBrowserError,
    })
  }, [
    liveSongs, bibleBrowserQuery, bibleBrowserResult, scriptureTranslation, availableTranslations,
    bibleBrowserProjectedRef, bibleBrowserProjectedTranslation, bibleBrowserHighlightedVerseNums,
    bibleBrowserCompareIds, bibleBrowserCompareResults, bibleBrowserCompareLoadingSet,
    recentScriptures, bibleBrowserLoading, bibleBrowserError,
  ])

  // Broadcast current time every second while playing so PWA progress bar stays in sync
  useEffect(() => {
    if (!audioPlaying) return
    const interval = setInterval(() => {
      if (!audioRef.current) return
      const song = liveSongs[selectedSongIdxRef.current]
      if (!song) return
      window.worshipsync.pwa?.broadcastAudioState?.({
        isPlaying: true,
        currentTime: audioRef.current.currentTime,
        duration: audioRef.current.duration || 0,
        lineupItemId: song.lineupItemId,
        // Without this, this ticker's own broadcast (missing trackName) wins the
        // race against playSong's one-off broadcast within ~1s and the PWA's
        // Music Player panel reverts to "Nothing playing yet".
        trackName: song.itemType === "music_player" && musicPlayerCurrentPath
          ? basenameOf(musicPlayerCurrentPath)
          : undefined,
      })
    }, 1000)
    return () => clearInterval(interval)
  }, [audioPlaying, liveSongs, musicPlayerCurrentPath])

  // Resync the preview and progress UI from the projection window's actual playback
  // position. The preview and projection are separate <video> elements that can drift
  // apart over a long video — the projection's reported position is authoritative and
  // also drives the videoState broadcast to the confidence monitor / PWA controller
  // (see slide:videoProgress handler in main).
  useEffect(() => {
    const cleanup = window.worshipsync.slide.onVideoProgress?.((data) => {
      const song = liveSongs[selectedSongIdxRef.current]
      if (!song || data.lineupItemId !== song.lineupItemId) return
      setVideoCurrentTime(data.currentTime)
      if (data.duration) setVideoDuration(data.duration)
      // Only resync the preview position while the video is actively playing.
      // After stopVideo() the preview is reset to 0; the projection's final
      // onVideoProgress report must not seek it back to the end.
      const preview = videoPreviewRef.current
      if (videoPlayingRef.current && preview && Math.abs(preview.currentTime - data.currentTime) > 0.75) {
        preview.currentTime = data.currentTime
      }
    })
    return () => cleanup?.()
  }, [liveSongs])

  // When going live, auto-start the network server (stage display + PWA controller)
  // and register the projection:ready listener. Server stops automatically when
  // the session ends unless the operator has "always-on" enabled in settings.
  useEffect(() => {
    if (!projectionOpen) return;
    window.worshipsync.stageDisplay.sessionStart().catch(() => {});
    window.worshipsync.slide.blank(true);
    setIsBlank(true);
    setActiveSlideIdx(-1);
    const cleanup = window.worshipsync.window.onProjectionReady(() => restoreProjectionStateRef.current());
    return cleanup;
  }, [projectionOpen]); // intentionally excludes restoreProjectionState — use ref above

  // Live runtime counter
  useEffect(() => {
    if (!projectionOpen) return;
    liveStartRef.current = Date.now();
    setLiveRuntime("00:00:00");
    const interval = setInterval(() => {
      const elapsed = Math.floor((Date.now() - liveStartRef.current) / 1000);
      const h = Math.floor(elapsed / 3600);
      const m = Math.floor((elapsed % 3600) / 60);
      const s = elapsed % 60;
      const pad = (n: number) => String(n).padStart(2, "0");
      setLiveRuntime(`${pad(h)}:${pad(m)}:${pad(s)}`);
    }, 1000);
    return () => clearInterval(interval);
  }, [projectionOpen]);

  // On mount: restore audio state from singleton if audio was playing before unmount
  useEffect(() => {
    if (_audio.el && !_audio.el.paused) {
      audioRef.current = _audio.el;
      audioContextRef.current = _audio.ctx;
      analyserRef.current = _audio.analyser;
      setAudioPlaying(true);
      setAudioDuration(_audio.el.duration || 0);
      setAudioCurrentTime(_audio.el.currentTime);
      if (audioTimerRef.current) clearInterval(audioTimerRef.current);
      audioTimerRef.current = setInterval(() => setAudioCurrentTime(_audio.el?.currentTime ?? 0), 100);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync audioLoop from builder preference when selecting an audio item
  useEffect(() => {
    const song = liveSongs[selectedSongIdx];
    if (song?.itemType === "media" && /\.(mp3|wav|ogg|m4a|aac|flac)$/i.test(song.mediaPath ?? "")) {
      const saved = mediaLoopPrefs[song.lineupItemId] ?? false;
      setAudioLoop(saved);
      if (audioRef.current) audioRef.current.loop = saved;
      if (_audio.el) _audio.el.loop = saved;
    }
  }, [selectedSongIdx, liveSongs, mediaLoopPrefs]);

  // When the selected item changes, stop viz/timer if leaving audio; reconnect if returning
  useEffect(() => {
    const song = liveSongs[selectedSongIdx];
    const isAudio = song?.itemType === "media" &&
      /\.(mp3|wav|ogg|m4a|aac|flac)$/i.test(song?.mediaPath ?? "");
    if (!isAudio) {
      stopViz();
      if (audioTimerRef.current) { clearInterval(audioTimerRef.current); audioTimerRef.current = null; }
      return;
    }
    // Returned to audio item — reconnect singleton and restart viz/timer if playing
    if (_audio.el && !_audio.el.paused) {
      audioRef.current = _audio.el;
      audioContextRef.current = _audio.ctx;
      analyserRef.current = _audio.analyser;
      if (!vizFrameRef.current) startViz();
      if (!audioTimerRef.current) {
        audioTimerRef.current = setInterval(() => setAudioCurrentTime(_audio.el?.currentTime ?? 0), 100);
      }
    }
  }, [liveSongs, selectedSongIdx, startViz, stopViz]);

  const computeCountdownDisplay = useCallback(() => {
    const dateStr = selectedService?.date ?? new Date().toLocaleDateString("en-CA");
    const target = new Date(`${dateStr}T${serviceTime}:00`);
    if (isNaN(target.getTime())) return "00:00:00";
    const diff = target.getTime() - Date.now();
    if (diff <= 0) return "00:00:00";
    const d = Math.floor(diff / 86400000);
    const h = Math.floor((diff % 86400000) / 3600000);
    const m = Math.floor((diff % 3600000) / 60000);
    const s = Math.floor((diff % 60000) / 1000);
    const pad = (n: number) => String(n).padStart(2, "0");
    return d > 0
      ? `${pad(d)}d ${pad(h)}:${pad(m)}:${pad(s)}`
      : `${pad(h)}:${pad(m)}:${pad(s)}`;
  }, [serviceTime, selectedService]);

  const startCountdown = useCallback(() => {
    setCountdownRunning(true);
    setIsBlank(false);
    const targetTime = getTargetTime();

    const firstSong = liveSongs.find((s) => s.itemType === "song");
    const firstUp = firstSong
      ? {
          title: firstSong.title,
          artist: firstSong.artist || undefined,
          sectionLabel: firstSong.slides[0]?.sectionLabel ?? "",
        }
      : undefined;

    // Send initial state to projection
    window.worshipsync.slide.logo(false);
    window.worshipsync.slide.countdown({ targetTime, running: true, firstUp });

    // Update local display every second
    const update = () => setCountdownDisplay(computeCountdownDisplay());
    update();
    countdownIntervalRef.current = setInterval(() => {
      const display = computeCountdownDisplay();
      setCountdownDisplay(display);
      if (display === "00:00:00") {
        stopCountdown();
      }
    }, 1000);
  }, [getTargetTime, computeCountdownDisplay, liveSongs]);

  const stopCountdown = useCallback(() => {
    setCountdownRunning(false);
    if (countdownIntervalRef.current) {
      clearInterval(countdownIntervalRef.current);
      countdownIntervalRef.current = null;
    }
    window.worshipsync.slide.countdown({ targetTime: "", running: false });
    window.worshipsync.slide.blank(true);
  }, []);

  // Keep refs current so the PWA countdown handler always calls the latest version
  startCountdownRef.current = startCountdown;
  stopCountdownRef.current  = stopCountdown;

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (confirmEndTimer.current) clearTimeout(confirmEndTimer.current);
      if (countdownIntervalRef.current)
        clearInterval(countdownIntervalRef.current);
      if (videoTimerRef.current) clearInterval(videoTimerRef.current);
      if (audioTimerRef.current) clearInterval(audioTimerRef.current);
      if (vizFrameRef.current) cancelAnimationFrame(vizFrameRef.current);
      // Don't pause audio or close AudioContext — singleton keeps it alive across navigation
      audioRef.current = null;
      audioContextRef.current = null;
      analyserRef.current = null;
    };
  }, []);

  // ── Keyboard nav ─────────────────────────────────────────────────────────
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      )
        return;
      if (e.key === "ArrowRight" || e.key === " ") {
        e.preventDefault();
        goNextSlide();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        goPrevSlide();
      } else if (e.key === "Tab") {
        e.preventDefault();
        if (e.shiftKey) goPrevSong();
        else goNextSong();
      } else if (e.key === "b" || e.key === "B") {
        e.preventDefault();
        if (isBlank) {
          if (activeSlideIdx >= 0) sendSlide(selectedSongIdx, activeSlideIdx);
          else { window.worshipsync.slide.blank(false); setIsBlank(false); }
        } else {
          toBlack();
        }
      } else if (e.key === "u" || e.key === "U") {
        e.preventDefault();
        if (isBlank) {
          if (activeSlideIdx >= 0) sendSlide(selectedSongIdx, activeSlideIdx);
          else { window.worshipsync.slide.blank(false); setIsBlank(false); }
        }
      } else if (e.key === "?" || (e.key === "/" && e.shiftKey)) {
        e.preventDefault();
        setShowHelp((v) => !v);
      } else if (e.key === "Escape") {
        setShowHelp(false);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [goNextSlide, goPrevSlide, goNextSong, goPrevSong, isBlank, activeSlideIdx, selectedSongIdx, sendSlide, toBlack]);



  // Scroll active slide into view when it changes
  useEffect(() => {
    if (activeSlideIdx < 0 || !slideGridRef.current) return;
    const el = slideGridRef.current.querySelector<HTMLElement>(`[data-slide-idx="${activeSlideIdx}"]`);
    el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [activeSlideIdx, selectedSongIdx]);

  // ── Derived ──────────────────────────────────────────────────────────────
  const currentSong = liveSongs[selectedSongIdx] ?? null;
  const currentSlide = currentSong?.slides[activeSlideIdx] ?? null;
  const nextSong = liveSongs[selectedSongIdx + 1] ?? null;
  const effectiveTheme = currentSong
    ? resolveTheme(currentSong)
    : DEFAULT_THEME;
  const effectiveBg = currentSong ? resolveBg(currentSong) : undefined;

  // Output preview always shows what's actually live, not what's currently selected.
  const liveSong = liveSongs[liveItemIdxRef.current] ?? null;
  const liveSlide = liveSong?.slides[liveSlideIdxRef.current] ?? null;
  const liveTheme = liveSong ? resolveTheme(liveSong) : DEFAULT_THEME;
  const liveBg = liveSong ? resolveBg(liveSong) : undefined;
  const liveNextUp = (() => {
    if (!liveSong || liveSlideIdxRef.current < 0) return null;
    const isReal = (s: { sectionType: string; lines: string[] }) =>
      s.sectionType !== "blank" && s.lines.filter(Boolean).length > 0;
    const nextInSong = liveSong.slides.slice(liveSlideIdxRef.current + 1).find(isReal);
    if (nextInSong) return { slide: nextInSong, songTitle: null as string | null, itemType: liveSong.itemType };
    for (let k = liveItemIdxRef.current + 1; k < liveSongs.length; k++) {
      const first = liveSongs[k].slides.find(isReal);
      if (first) return { slide: first, songTitle: liveSongs[k].title, itemType: liveSongs[k].itemType };
    }
    return null;
  })();

  // ── Media collection: index sync + reset-on-select + auto-advance ────────
  useEffect(() => { mediaCollectionIndexRef.current = mediaCollectionIndex; }, [mediaCollectionIndex]);

  // Reset to the first item when browsing to a collection that isn't currently
  // live — but leave a live collection's position alone if you select back to
  // it, and don't override an explicit previewCollectionItem pick.
  useEffect(() => {
    if (suppressCollectionResetRef.current) { suppressCollectionResetRef.current = false; return; }
    if (currentSong?.itemType === "media_collection" && liveItemIdxRef.current !== selectedSongIdx) {
      setMediaCollectionIndex(0);
      mediaCollectionIndexRef.current = 0;
    }
  }, [currentSong?.lineupItemId, selectedSongIdx]);

  // Reset the video progress display when browsing to a video item that isn't
  // the one currently live. videoCurrentTime/videoDuration are shared across
  // every video item (standalone or in a collection) rather than per-item, so
  // without this, merely clicking a freshly-selected video carries over stale
  // numbers from whatever video was viewed before it — e.g. having been 4
  // minutes into a 5-minute video and then selecting an unrelated 1-minute
  // video computes a >100% progress fill until its own metadata loads.
  useEffect(() => {
    if (liveItemIdxRef.current === selectedSongIdx) return;
    setVideoCurrentTime(0);
    setVideoDuration(0);
  }, [currentSong?.lineupItemId, selectedSongIdx]);

  // Scan the music player's folder whenever it's selected or the folder changes
  useEffect(() => {
    if (currentSong?.itemType !== "music_player") return;
    const dir = currentSong.musicPlayerDir;
    setMusicPlayerCurrentPath(null);
    if (!dir) { setScannedSongs([]); return; }
    setScanningDir(true);
    window.worshipsync.music.scanDirectory(dir)
      .then(setScannedSongs)
      .catch(() => setScannedSongs([]))
      .finally(() => setScanningDir(false));
  }, [currentSong?.lineupItemId, currentSong?.itemType, currentSong?.musicPlayerDir]);

  // Scan every music_player item's folder (not just whichever one is open above)
  // so the PWA controller can show a track list for any of them at any time.
  const musicPlayerDirsSignature = liveSongs
    .filter(s => s.itemType === "music_player" && s.musicPlayerDir)
    .map(s => `${s.lineupItemId}:${s.musicPlayerDir}`)
    .join("|");
  useEffect(() => {
    const players = liveSongs.filter(s => s.itemType === "music_player" && s.musicPlayerDir);
    players.forEach(s => {
      window.worshipsync.music.scanDirectory(s.musicPlayerDir!)
        .then(list => setMusicPlayerTrackCache(prev => ({ ...prev, [s.lineupItemId]: list })))
        .catch(() => {});
    });
    const validIds = new Set(players.map(s => s.lineupItemId));
    setMusicPlayerTrackCache(prev => {
      const next: typeof prev = {};
      for (const key of Object.keys(prev)) {
        const id = Number(key);
        if (validIds.has(id)) next[id] = prev[id];
      }
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [musicPlayerDirsSignature]);

  // Auto-advance: images advance on a timer; videos advance via their own "ended"
  // event (wired in the render branch below) so they're never cut off early.
  useEffect(() => {
    if (mediaCollectionTimerRef.current) { clearTimeout(mediaCollectionTimerRef.current); mediaCollectionTimerRef.current = null; }
    if (!currentSong || currentSong.itemType !== "media_collection") return;
    const isLive = !isBlank && !isLogo && liveItemIdxRef.current === selectedSongIdx;
    if (!isLive) return;
    const cfg = parseMediaCollection(currentSong.mediaCollection);
    if (!cfg.autoAdvance || cfg.items.length === 0) return;
    const path = cfg.items[mediaCollectionIndex];
    if (path && /\.(mp4|webm|mov)$/i.test(path)) return;
    mediaCollectionTimerRef.current = setTimeout(() => {
      const next = mediaCollectionIndex + 1;
      if (next < cfg.items.length) showCollectionItemRef.current(next);
      else if (cfg.loop) showCollectionItemRef.current(0);
    }, Math.max(1, cfg.intervalSeconds) * 1000);
    return () => { if (mediaCollectionTimerRef.current) clearTimeout(mediaCollectionTimerRef.current); };
  }, [currentSong, mediaCollectionIndex, isBlank, isLogo, selectedSongIdx]);

  // Shown in the mini confidence-monitor preview on the last lyrics slide of an item —
  // mirrors the actual confidence monitor, which only shows this strip when the next
  // slide is a later section of the SAME song. When the next item is a different song,
  // the actual confidence monitor hides this strip (the trailing blank slide's enlarged
  // "Next Song" preview covers that transition instead), so this stays hidden too.
  const showLiveNextPanel = liveSong?.itemType !== "scripture" && !!liveNextUp && !liveNextUp.songTitle
    && liveNextUp.slide.sectionType !== "blank" && liveNextUp.slide.lines.filter(Boolean).length > 0;
  const liveNextPanel = liveNextUp && (
    <div className="shrink-0 px-1.5 pt-0.5 pb-1" style={{ borderTop: "1px solid rgba(255,255,255,0.1)", background: "rgba(255,255,255,0.03)" }}>
      <p className="text-[6px] font-black uppercase tracking-wider leading-none mb-0.5" style={{ color: "rgba(255,255,255,0.28)" }}>
        Next
      </p>
      <p className="text-[7px] leading-snug line-clamp-1 text-center" style={{ color: "rgba(255,255,255,0.45)" }}>
        {liveNextUp.slide.lines.filter(Boolean)[0]}
      </p>
    </div>
  );

  // Enlarged "Next Song" treatment for the trailing blank slide — mirrors the centered
  // preview shown on the actual confidence monitor (song title + first 2 lines).
  const liveEnlargedNext = liveNextUp?.songTitle && liveNextUp.itemType === "song" && (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-0.5 px-2 text-center" style={{ background: "#000" }}>
      <span className="text-[6px] font-extrabold uppercase tracking-widest" style={{ color: "rgba(251,191,36,0.6)" }}>Next Song</span>
      <span className="text-[11px] font-extrabold leading-tight line-clamp-1" style={{ color: "#fbbf24" }}>{liveNextUp.songTitle}</span>
      {liveNextUp.slide.sectionLabel && (
        <span className="text-[5px] font-bold uppercase tracking-wider rounded px-1 py-px" style={{ color: "rgba(251,191,36,0.5)", border: "1px solid rgba(251,191,36,0.3)", background: "rgba(251,191,36,0.08)" }}>
          {liveNextUp.slide.sectionLabel}
        </span>
      )}
      <div className="text-[7px] leading-snug line-clamp-2" style={{ color: "rgba(255,255,255,0.45)" }}>
        {liveNextUp.slide.lines.filter(Boolean).slice(0, 2).map((line, i) => <div key={i}>{line}</div>)}
      </div>
    </div>
  );

  const nextUp = useMemo(() => {
    if (!currentSong || activeSlideIdx < 0) return null;
    const nextIdx = activeSlideIdx + 1;
    if (nextIdx < currentSong.slides.length) {
      return { slide: currentSong.slides[nextIdx], songTitle: null };
    }
    if (nextSong && nextSong.slides.length > 0) {
      return { slide: nextSong.slides[0], songTitle: nextSong.title };
    }
    return null;
  }, [currentSong, activeSlideIdx, nextSong]);

  const sectionTabs = useMemo(() => {
    if (!currentSong || currentSong.slides.length === 0) return [];
    const seen = new Set<number>();
    const tabs: { sectionId: number; label: string; fullLabel: string; firstSlideIdx: number }[] = [];
    currentSong.slides.forEach((slide, i) => {
      if (slide.sectionType === "blank" || seen.has(slide.sectionId)) return;
      seen.add(slide.sectionId);
      let label: string;
      if (currentSong.itemType === "scripture") {
        const verseMatch = slide.sectionLabel.match(/:(\d+)/);
        label = verseMatch ? verseMatch[1] : String(tabs.length + 1);
      } else {
        const abbrev = SECTION_ABBREVS[slide.sectionType] ?? slide.sectionLabel[0]?.toUpperCase() ?? "?";
        const numMatch = slide.sectionLabel.match(/\d+$/);
        label = numMatch ? abbrev + numMatch[0] : abbrev;
      }
      tabs.push({ sectionId: slide.sectionId, label, fullLabel: slide.sectionLabel, firstSlideIdx: i });
    });
    return tabs;
  }, [currentSong]);

  const activeSectionId = currentSlide?.sectionId ?? -1;

  if (!selectedService) {
    return (
      <div className="h-full flex items-center justify-center bg-background text-foreground">
        <div className="text-center">
          <Music className="h-10 w-10 text-muted-foreground mx-auto mb-3" />
          <p className="text-sm text-muted-foreground mb-2">
            No service loaded
          </p>
          <p className="text-xs text-muted-foreground">
            Go to Builder, prepare a lineup, and click Go Live
          </p>
        </div>
      </div>
    );
  }

  // ── Pre-live idle ──────────────────────────────────────────────────────
  if (!projectionOpen) {
    return (
      <PreLiveIdle
        serviceLabel={selectedService.label}
        songs={liveSongs}
        canGoLive={liveSongs.length > 0}
        onStartLive={startLive}
        displays={displays}
        selectedDisplayId={selectedDisplayId}
        onDisplayChange={(id) => {
          setSelectedDisplayId(id);
          window.worshipsync.appState.set({ outputDisplayId: id }).catch(() => {});
        }}
        selectedConfidenceDisplayId={selectedConfidenceDisplayId}
        onConfidenceDisplayChange={(id) => {
          setSelectedConfidenceDisplayId(id);
          window.worshipsync.appState.set({ confidenceDisplayId: id }).catch(() => {});
          if (confidenceOpen && id !== undefined) window.worshipsync.confidence.move(id);
        }}
        confidenceOpen={confidenceOpen}
        onToggleConfidence={() => {
          const next = !confidenceOpen;
          if (confidenceOpen) { window.worshipsync.confidence.close(); setConfidenceOpen(false); }
          else { window.worshipsync.confidence.open(selectedConfidenceDisplayId); setConfidenceOpen(true); }
          if (confidenceSaveTimerRef.current) clearTimeout(confidenceSaveTimerRef.current);
          setConfidenceSaveToast(next);
          confidenceSaveTimerRef.current = setTimeout(() => setConfidenceSaveToast(null), 5000);
        }}
      />
    );
  }

  return (
    <div className="h-full flex flex-col overflow-hidden bg-background text-foreground relative">
      {/* Click-away overlay for switcher */}
      {showSwitcher && (
        <div className="fixed inset-0 z-40" onClick={() => { setShowSwitcher(false); setPendingSwitch(null); }} />
      )}

      {/* ── Confidence default save toast — non-blocking, auto-dismisses in 5s ── */}
      {confidenceSaveToast !== null && (
        <div className="absolute bottom-24 left-1/2 -translate-x-1/2 z-50 pointer-events-none flex justify-center">
          <div className="pointer-events-auto flex items-center gap-2.5 bg-card border border-border shadow-lg rounded-full px-3.5 py-2 text-[12px]">
            <span className={`h-2 w-2 rounded-full shrink-0 ${confidenceSaveToast ? "bg-amber-400" : "bg-muted-foreground/40"}`} />
            <span className="text-foreground font-medium">
              Save confidence monitor <span className="font-bold">{confidenceSaveToast ? "ON" : "OFF"}</span> as default?
            </span>
            <button
              className="text-primary font-semibold hover:text-primary/80 transition-colors ml-1"
              onClick={() => {
                if (confidenceSaveTimerRef.current) clearTimeout(confidenceSaveTimerRef.current);
                window.worshipsync.appState.set({ confidenceEnabled: confidenceSaveToast }).catch(() => {});
                setConfidenceSaveToast(null);
              }}
            >
              Save
            </button>
            <button
              className="text-muted-foreground hover:text-foreground transition-colors"
              onClick={() => {
                if (confidenceSaveTimerRef.current) clearTimeout(confidenceSaveTimerRef.current);
                setConfidenceSaveToast(null);
              }}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* ── Routing-changed undo toast — non-blocking, auto-dismisses in 5s ── */}
      {routingUndoState && (
        <div className="absolute bottom-16 left-1/2 -translate-x-1/2 z-50 pointer-events-none flex justify-center">
          <div className="pointer-events-auto flex items-center gap-2.5 bg-card border border-border shadow-lg rounded-full px-3.5 py-2 text-[12px]">
            <Tv className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
            <span className="text-foreground font-medium">Routing saved</span>
            <button
              className="text-primary font-semibold hover:text-primary/80 transition-colors ml-1"
              onClick={() => {
                if (routingUndoTimerRef.current) clearTimeout(routingUndoTimerRef.current);
                setRoutingUndoState(null);
                const { prevMain, prevConf } = routingUndoState;
                if (prevMain !== undefined) {
                  setSelectedDisplayId(prevMain);
                  window.worshipsync.appState.set({ outputDisplayId: prevMain }).catch(() => {});
                  if (projectionOpen) window.worshipsync.window.moveProjection(prevMain);
                }
                if (prevConf !== undefined) {
                  setSelectedConfidenceDisplayId(prevConf);
                  window.worshipsync.appState.set({ confidenceDisplayId: prevConf }).catch(() => {});
                  if (confidenceOpen) window.worshipsync.confidence.move(prevConf);
                }
              }}
            >
              Undo
            </button>
            <button
              className="text-muted-foreground hover:text-foreground transition-colors"
              onClick={() => {
                if (routingUndoTimerRef.current) clearTimeout(routingUndoTimerRef.current);
                setRoutingUndoState(null);
              }}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* ═════ TOP HEADER BAR ═════ */}
      <div
        className="h-11 shrink-0 border-b border-border bg-card/95 flex items-center px-3 gap-2.5 relative z-10"
        style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
      >
        {/* ON AIR badge */}
        <div className="flex items-center gap-1.5 shrink-0 bg-red-500/10 border border-red-500/30 rounded px-2 py-1" style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}>
          <span className="flex h-2 w-2 relative">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-500 opacity-75" />
            <span className="relative inline-flex rounded-full h-2 w-2 bg-red-500" />
          </span>
          <span className="text-[10px] font-black text-red-400 tracking-widest">ON AIR</span>
        </div>

        <div className="h-4 w-px bg-border shrink-0" />

        {/* Service name + switcher */}
        <div className="relative" style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}>
          <button
            onClick={openSwitcher}
            className="flex items-center gap-1 group hover:text-primary transition-colors"
          >
            <span className="text-sm font-semibold truncate max-w-[180px]">{selectedService.label}</span>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground group-hover:text-primary" />
          </button>

          {/* Switcher dropdown */}
          {showSwitcher && (
            <div className="absolute top-full left-0 mt-1 w-72 z-50 bg-card border border-border shadow-xl rounded-lg overflow-hidden">
              <div className="p-2 border-b border-border">
                <div className="relative">
                  <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                  <input
                    autoFocus
                    value={switcherSearch}
                    onChange={(e) => handleSwitcherSearch(e.target.value)}
                    placeholder="Search lineups…"
                    className="w-full pl-7 pr-2 py-1.5 text-xs bg-input rounded border border-border focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                </div>
              </div>
              <div className="max-h-60 overflow-y-auto">
                {!switcherSearch.trim() ? (
                  <>
                    <p className="px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Upcoming Lineups</p>
                    {recentServices.length === 0 && <p className="px-3 py-2 text-xs text-muted-foreground">No upcoming services</p>}
                    {recentServices.map((svc) => (
                      <SwitcherRow key={svc.id} svc={svc} isCurrent={svc.id === selectedService.id} isPending={pendingSwitch?.id === svc.id} onSelect={() => requestSwitch(svc)} />
                    ))}
                  </>
                ) : switcherResults.length === 0 ? (
                  <p className="px-3 py-2 text-xs text-muted-foreground">No results</p>
                ) : (
                  switcherResults.map((svc) => (
                    <SwitcherRow key={svc.id} svc={svc} isCurrent={svc.id === selectedService.id} isPending={pendingSwitch?.id === svc.id} onSelect={() => requestSwitch(svc)} />
                  ))
                )}
              </div>
              {pendingSwitch && (
                <div className="border-t border-border bg-amber-500/10 px-3 py-2 flex items-center gap-2">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                  <p className="text-[11px] text-amber-500 font-medium flex-1 truncate min-w-0">Switch to "{pendingSwitch.label}"?</p>
                  <button onClick={() => { setShowSwitcher(false); setPendingSwitch(null); }} className="text-[11px] text-muted-foreground hover:text-foreground shrink-0">Cancel</button>
                  <button onClick={confirmSwitch} className="text-[11px] font-semibold text-amber-500 hover:text-amber-400 shrink-0">Confirm</button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Live Runtime — center, prominent */}
        <div className="flex-1 flex justify-center">
          <span className="text-xs font-semibold tabular-nums text-muted-foreground tracking-wide">{liveRuntime}</span>
        </div>

        {/* Right actions */}
        <div className="flex items-center gap-1.5 shrink-0" style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}>
          {/* Keyboard help */}
          <button
            onClick={() => setShowHelp(true)}
            title="Keyboard shortcuts (?)"
            className="h-7 w-7 rounded flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-accent/50 transition-colors"
          >
            <Keyboard className="h-3.5 w-3.5" />
          </button>

          {/* Edit in Builder */}
          {onSwitchToBuilder && (
            <button
              onClick={onSwitchToBuilder}
              className="h-7 flex items-center gap-1.5 px-2.5 rounded text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-accent/50 transition-colors border border-border"
            >
              <Pencil className="h-3 w-3" /> Builder
            </button>
          )}

          <div className="h-4 w-px bg-border" />

          {/* End Show */}
          <button
            onClick={endShow}
            className={`h-7 flex items-center gap-1.5 px-3 rounded text-xs font-semibold transition-colors ${
              confirmEndShow
                ? "bg-red-500 text-white hover:bg-red-600"
                : "bg-destructive/10 text-destructive hover:bg-destructive hover:text-destructive-foreground border border-destructive/30"
            }`}
          >
            {confirmEndShow ? "Confirm?" : "End Show"}
          </button>
        </div>
      </div>

      {/* ═════ BODY: Left + Center + Right ═════ */}
      <div className="flex-1 flex overflow-hidden min-h-0">

      {/* ═════ LEFT: Run of Show (240px) ═════ */}
      <div className="w-[240px] shrink-0 border-r border-border flex flex-col bg-card">
        <div className="px-3 py-2.5 border-b border-border flex items-center justify-between shrink-0">
          <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Run of Show</span>
          <button onClick={() => setShowLibrary(true)} className="text-[10px] font-semibold text-primary/70 hover:text-primary transition-colors flex items-center gap-0.5">
            <Plus className="h-3 w-3" />Add
          </button>
        </div>

        <div className="flex-1 overflow-y-auto">
          {liveSongs.map((song, i) => {
            const isCurrent = selectedSongIdx === i;
            const isFinished = i < selectedSongIdx;
            const isNextItem = i === selectedSongIdx + 1;
            const isSection = song.itemType === "section";
            const isCountdown = song.itemType === "countdown";
            const isScripture = song.itemType === "scripture";
            const isBible = song.itemType === "bible";
            const isMedia = song.itemType === "media";
            const isAudioItem = isMedia && /\.(mp3|wav|ogg|m4a|aac|flac)$/i.test(song.mediaPath ?? "");
            const isVideoItem = isMedia && /\.(mp4|webm|mov)$/i.test(song.mediaPath ?? "");
            const isMediaCollection = song.itemType === "media_collection";
            const isMusicPlayer = song.itemType === "music_player";
            const isAnnouncement = song.itemType === "announcement";
            const isCustomText = song.itemType === "custom_text";

            // Section headers — visual dividers with per-section add button
            if (isSection) {
              return (
                <div key={song.lineupItemId} className="flex flex-col mt-1">
                  <div className="flex items-center gap-1.5 px-2 pt-2.5 pb-1.5 mx-2 rounded-md bg-muted/40">
                    <Layers className="h-3 w-3 text-muted-foreground/60 shrink-0" />
                    <span className="text-[9px] font-black uppercase tracking-widest text-muted-foreground/80 truncate flex-1">
                      {song.title}
                    </span>
                    <button
                      onClick={() => { setInsertAfterSectionId(song.lineupItemId); setShowLibrary(true); }}
                      className="text-[9px] text-muted-foreground/50 hover:text-primary transition-colors font-semibold shrink-0 flex items-center gap-0.5"
                    >
                      <Plus className="h-2.5 w-2.5" />Add
                    </button>
                  </div>
                </div>
              );
            }

            const Icon = isCountdown ? Timer : isScripture || isBible ? BookOpen : isMedia ? (isVideoItem ? Film : isAudioItem ? Volume2 : ImageIcon) : isMediaCollection ? Layers : isMusicPlayer ? Music2 : isAnnouncement ? Megaphone : isCustomText ? Type : Music;

            const selectItem = () => {
              const isLiveItem = i === liveItemIdxRef.current;
              setSelectedSongIdx(i);
              if (isLiveItem) {
                // Restore the projected slide so the grid scrolls back to it
                setActiveSlideIdx(liveSlideIdxRef.current);
              } else {
                // New item — reset to -1 and scroll grid to top
                setActiveSlideIdx(-1);
                requestAnimationFrame(() => {
                  if (slideGridRef.current) slideGridRef.current.scrollTop = 0;
                });
              }
              // Stop the timer — stamp when we stopped so restore can calculate elapsed time
              if (videoTimerRef.current) {
                clearInterval(videoTimerRef.current);
                videoTimerRef.current = null;
                if (videoPlaying) videoTimerStoppedAtRef.current = Date.now();
              }
              if (vizFrameRef.current) { cancelAnimationFrame(vizFrameRef.current); vizFrameRef.current = null; }
              // Keep audio playing — viz/timer are handled by the currentSong effect
              audioRef.current = null;
              audioContextRef.current = null;
              analyserRef.current = null;
            };

            const rowContent = (
              <>
                <div className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0 ${isCurrent ? "bg-red-500 text-white shadow-[0_0_8px_rgba(239,68,68,0.4)]" : "bg-muted text-muted-foreground"}`}>
                  <Icon className="h-3 w-3" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className={`text-[12px] font-medium truncate ${isCurrent ? "text-red-400 font-semibold" : isFinished ? "text-muted-foreground" : "text-foreground"}`}>
                    {isMedia && song.mediaPath ? basenameOf(song.mediaPath) || song.title : song.title}
                  </p>
                  <p className="text-[10px] text-muted-foreground truncate">
                    {isCountdown ? "Countdown" : isBible ? "Bible Browser" : isScripture ? "Scripture" : isMedia ? (isVideoItem ? "Video" : isAudioItem ? "Audio" : "Image") : isMediaCollection ? `Collection · ${parseMediaCollection(song.mediaCollection).items.length} items` : isMusicPlayer ? (song.musicPlayerDir ? basenameOf(song.musicPlayerDir) : "No folder set") : isAnnouncement ? "Announcement" : isCustomText ? "Custom Text" : song.artist || "Song"}
                    {!isCountdown && !isMedia && !isMediaCollection && !isMusicPlayer && song.slides.length > 0 && (
                      <span className="ml-1 opacity-50">· {song.slides.filter(s => s.sectionType !== "blank").length} slides</span>
                    )}
                  </p>
                </div>
                {isFinished && <span className="text-[9px] font-semibold text-muted-foreground/70 shrink-0 bg-muted px-1 py-0.5 rounded leading-none">Done</span>}
                {isNextItem && <span className="text-[9px] font-semibold text-primary shrink-0 bg-primary/10 px-1 py-0.5 rounded leading-none">NEXT</span>}
                {isCurrent && <span className="h-1.5 w-1.5 rounded-full bg-red-500 animate-pulse shrink-0" />}
              </>
            );

            // Media collections expand like a tree node — chevron reveals each
            // file underneath, clickable to jump straight to it.
            if (isMediaCollection) {
              const cfg = parseMediaCollection(song.mediaCollection);
              const isExpanded = expandedCollectionIds.has(song.lineupItemId);
              const patchCfg = (patch: Partial<MediaCollectionConfig>) => setMediaCollectionConfig(song.lineupItemId, patch);
              const moveItem = (mi: number, dir: -1 | 1) => {
                const next = mi + dir;
                if (next < 0 || next >= cfg.items.length) return;
                const items = [...cfg.items];
                [items[mi], items[next]] = [items[next], items[mi]];
                patchCfg({ items });
              };
              const removeItem = (mi: number) => patchCfg({ items: cfg.items.filter((_, j) => j !== mi) });
              const addMoreItems = () => {
                // Open the Library so already-uploaded media can be picked, not
                // just files browsed fresh from disk.
                pendingCollectionAppendRef.current = [];
                setCollectionAppendTarget(song.lineupItemId);
                setShowLibrary(true);
              };
              return (
                <div key={song.lineupItemId}>
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={selectItem}
                    onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); selectItem(); } }}
                    className={`w-full text-left flex items-center gap-1 px-1.5 py-3 border-b border-border/60 transition-colors cursor-pointer ${
                      isCurrent ? "bg-red-500/10 border-l-[3px] border-l-red-500" : isFinished ? "opacity-40" : "hover:bg-accent/40"
                    }`}
                  >
                    <button
                      onClick={e => {
                        e.stopPropagation();
                        setExpandedCollectionIds(prev => {
                          const next = new Set(prev);
                          next.has(song.lineupItemId) ? next.delete(song.lineupItemId) : next.add(song.lineupItemId);
                          return next;
                        });
                      }}
                      title={isExpanded ? "Collapse" : "Expand"}
                      className="shrink-0 p-1 text-muted-foreground/50 hover:text-foreground transition-colors"
                    >
                      <ChevronRight className={`h-3.5 w-3.5 transition-transform ${isExpanded ? "rotate-90" : ""}`} />
                    </button>
                    {rowContent}
                  </div>
                  {isExpanded && (
                    <div className="pb-1">
                      {cfg.items.map((p, mi) => {
                        const filename = basenameOf(p) || p;
                        const vid = /\.(mp4|webm|mov)$/i.test(p);
                        const isThisLive = liveItemIdxRef.current === i && liveMediaCollectionIndexRef.current === mi && !isBlank && !isLogo;
                        return (
                          <div
                            key={`${song.lineupItemId}-${mi}`}
                            role="button"
                            tabIndex={0}
                            onClick={() => vid ? previewCollectionItem(i, mi) : showCollectionItemAt(i, mi)}
                            onKeyDown={e => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                vid ? previewCollectionItem(i, mi) : showCollectionItemAt(i, mi);
                              }
                            }}
                            className={`group w-full text-left flex items-center gap-1.5 pl-9 pr-1.5 py-1.5 border-b border-border/30 transition-colors cursor-pointer ${
                              isThisLive ? "bg-red-500/10" : "hover:bg-accent/30"
                            }`}
                          >
                            <span className="text-[9px] text-muted-foreground/50 tabular-nums w-4 text-right shrink-0">{mi + 1}</span>
                            {vid ? <Play className="h-2.5 w-2.5 text-muted-foreground shrink-0" /> : <ImageIcon className="h-2.5 w-2.5 text-muted-foreground shrink-0" />}
                            <span className="flex-1 min-w-0 truncate text-[11px] text-foreground" title={filename}>{filename}</span>
                            {isThisLive && <span className="h-1.5 w-1.5 rounded-full bg-red-500 animate-pulse shrink-0" />}
                            <div
                              className="flex items-center gap-0 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity"
                              onClick={e => e.stopPropagation()}
                            >
                              <button onClick={() => moveItem(mi, -1)} disabled={mi === 0} title="Move up" className="p-0.5 text-muted-foreground/50 hover:text-foreground disabled:opacity-20 disabled:cursor-not-allowed transition-colors">
                                <ChevronUp className="h-3 w-3" />
                              </button>
                              <button onClick={() => moveItem(mi, 1)} disabled={mi === cfg.items.length - 1} title="Move down" className="p-0.5 text-muted-foreground/50 hover:text-foreground disabled:opacity-20 disabled:cursor-not-allowed transition-colors">
                                <ChevronDown className="h-3 w-3" />
                              </button>
                              <button onClick={() => removeItem(mi)} title="Remove from collection" className="p-0.5 text-muted-foreground/50 hover:text-destructive transition-colors">
                                <X className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                      {cfg.items.length === 0 && (
                        <p className="pl-9 pr-3 py-2 text-[10px] text-muted-foreground/40">No items in this collection.</p>
                      )}
                      <button
                        onClick={addMoreItems}
                        className="w-full text-left flex items-center gap-1.5 pl-9 pr-3 py-1.5 text-[11px] font-semibold text-primary hover:text-primary/80 transition-colors"
                      >
                        <Plus className="h-3 w-3" /> Add item
                      </button>
                    </div>
                  )}
                </div>
              );
            }

            return (
              <button
                key={song.lineupItemId}
                onClick={selectItem}
                className={`w-full text-left flex items-center gap-2 px-3 py-3 border-b border-border/60 transition-colors ${
                  isCurrent ? "bg-red-500/10 border-l-[3px] border-l-red-500" : isFinished ? "opacity-40" : "hover:bg-accent/40"
                }`}
              >
                {rowContent}
              </button>
            );
          })}
        </div>
      </div>

      {/* ── CENTER + RIGHT + OUTPUT BAR column ── */}
      <div className="flex-1 flex flex-col overflow-hidden min-h-0">
      <div className="flex-1 flex overflow-hidden min-h-0">

      {/* ═════ CENTER: Main Slide Area ═════ */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden bg-background">
        {currentSong?.itemType === "section" ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center px-8 gap-3">
            <Layers className="h-10 w-10 text-muted-foreground/30" />
            <p className="text-sm font-semibold text-foreground">{currentSong.title}</p>
            <p className="text-xs text-muted-foreground max-w-xs">This is a section divider. Select an item below it to continue presenting.</p>
          </div>
        ) : currentSong?.itemType === "announcement" ? (
          /* ── Announcement ── */
          <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
            <div className="flex items-center gap-2 px-6 pt-5 pb-3 shrink-0">
              <Megaphone className="h-4 w-4 text-muted-foreground shrink-0" />
              <h2 className="text-sm font-bold">{currentSong.title || "Announcement"}</h2>
            </div>
            <div className="flex-1 overflow-y-auto px-6 pb-4 space-y-2">
              {(currentSong.slides[0]?.cards ?? []).filter(c => c.heading).length > 0 ? (
                (currentSong.slides[0]?.cards ?? []).filter(c => c.heading).map(card => (
                  <div key={card.id} className="flex gap-3 p-3 bg-card rounded-lg border border-border">
                    {(card.day || card.time) && (
                      <div className="shrink-0 rounded px-2 py-1 text-center text-[10px] font-bold leading-tight"
                        style={{ background: '#fbbf24', color: '#000', minWidth: 40 }}>
                        {card.day && <div>{card.day}</div>}
                        {card.time && <div>{card.time}</div>}
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-semibold leading-tight">{card.heading}</p>
                      {card.location && <p className="text-xs text-muted-foreground mt-0.5">{card.location}</p>}
                      {card.description && <p className="text-xs text-muted-foreground">{card.description}</p>}
                    </div>
                  </div>
                ))
              ) : (
                <p className="text-sm text-muted-foreground py-4 text-center">No events yet — add them in the builder.</p>
              )}
            </div>
            <div className="shrink-0 px-6 pb-5 pt-2 border-t border-border">
              <Button
                size="lg" className="gap-2 w-full"
                disabled={!(currentSong.slides[0]?.cards ?? []).filter(c => c.heading).length}
                onClick={() => sendSlide(selectedSongIdx, 0)}
              >
                <Cast className="h-5 w-5" /> Show on Screen
              </Button>
            </div>
          </div>
        ) : currentSong?.itemType === "countdown" ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center px-8">
            <Timer className="h-16 w-16 text-muted-foreground mb-6" />
            <h2 className="text-lg font-bold mb-2">Countdown Timer</h2>
            <p className="text-sm text-muted-foreground mb-6">
              Counting down to service at{" "}
              <span className="font-semibold text-foreground">
                {new Date(`2000-01-01T${serviceTime}`).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true })}
              </span>
              {" "}
              <span className="text-xs font-medium bg-muted rounded px-1.5 py-0.5">
                {(() => {
                  const tz = getEffectiveTz();
                  try {
                    return new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value ?? tz;
                  } catch { return tz; }
                })()}
              </span>
            </p>
            <div className="rounded-2xl border border-border bg-card px-12 py-8 mb-8">
              <span className="text-6xl font-mono font-bold tracking-wider text-foreground">
                {countdownRunning ? countdownDisplay : computeCountdownDisplay()}
              </span>
            </div>
            <div className="flex items-center gap-3">
              {!countdownRunning ? (
                <Button size="lg" className="gap-2" onClick={startCountdown}>
                  <Play className="h-5 w-5 fill-current" /> Show Countdown
                </Button>
              ) : (
                <Button size="lg" variant="destructive" className="gap-2" onClick={stopCountdown}>
                  <Square className="h-4 w-4 fill-current" /> Hide Countdown
                </Button>
              )}
            </div>
            <p className="text-[11px] text-muted-foreground mt-6 max-w-sm">
              Click Show Countdown to display it on the projection screen. It hides automatically when it reaches zero.
            </p>
          </div>
        ) : currentSong?.itemType === "bible" ? (
          /* ── Bible Browser ── */
          <div className="flex-1 flex flex-col overflow-hidden m-2 rounded-xl bg-card ring-1 ring-white/[0.06]">

            {/* ─ Search + Recent chips + Compare ─ */}
            <div className="shrink-0 border-b border-border px-4 pt-3.5 pb-3">
              <form
                className="flex items-center gap-2"
                onSubmit={e => { e.preventDefault(); bibleBrowserSearch(bibleBrowserQuery, scriptureTranslation, bibleBrowserCompareIds); }}
              >
                <div className="relative flex-1 min-w-0">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground/40 pointer-events-none z-10" />
                  <input
                    ref={bibleBrowserInputRef}
                    value={bibleBrowserQuery}
                    onChange={e => {
                      const val = e.target.value;
                      setBibleBrowserQuery(val);
                      const q = val.trim().toLowerCase();
                      if (!q || val.includes(':')) {
                        setBibleSuggestions([]);
                        return;
                      }
                      const matches = BIBLE_BOOKS.filter(b => b.toLowerCase().startsWith(q)).slice(0, 7);
                      setBibleSuggestions(matches);
                      setBibleSuggestionIdx(-1);
                    }}
                    onKeyDown={e => {
                      if (bibleSuggestions.length === 0) return;
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        setBibleSuggestionIdx(i => Math.min(i + 1, bibleSuggestions.length - 1));
                      } else if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        setBibleSuggestionIdx(i => Math.max(i - 1, -1));
                      } else if (e.key === 'Enter' && bibleSuggestionIdx >= 0) {
                        e.preventDefault();
                        setBibleBrowserQuery(bibleSuggestions[bibleSuggestionIdx] + ' ');
                        setBibleSuggestions([]);
                        setBibleSuggestionIdx(-1);
                      } else if (e.key === 'Escape') {
                        setBibleSuggestions([]);
                        setBibleSuggestionIdx(-1);
                      }
                    }}
                    onBlur={() => setTimeout(() => { setBibleSuggestions([]); setBibleSuggestionIdx(-1); }, 150)}
                    placeholder="John 3:16 · Romans 8:28–39 · Psalm 23"
                    className="w-full h-9 pl-9 pr-8 text-sm bg-input border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary transition-colors"
                  />
                  {bibleBrowserQuery && (
                    <button
                      type="button"
                      onClick={() => {
                        setBibleBrowserQuery("");
                        setBibleBrowserResult(null);
                        setBibleBrowserError(null);
                        setBibleSuggestions([]);
                        setBibleSuggestionIdx(-1);
                        bibleBrowserInputRef.current?.focus();
                      }}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 h-4 w-4 flex items-center justify-center rounded-full bg-muted-foreground/20 hover:bg-muted-foreground/40 transition-colors"
                      aria-label="Clear search"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  )}
                  {bibleSuggestions.length > 0 && (
                    <div className="absolute top-full left-0 right-0 mt-1 bg-popover border border-border rounded-lg shadow-lg z-50 overflow-hidden">
                      {bibleSuggestions.map((book, i) => (
                        <button
                          key={book}
                          type="button"
                          onMouseDown={e => {
                            e.preventDefault();
                            setBibleBrowserQuery(book + ' ');
                            setBibleSuggestions([]);
                            setBibleSuggestionIdx(-1);
                            bibleBrowserInputRef.current?.focus();
                          }}
                          className={`w-full text-left px-3 py-2 text-sm transition-colors ${
                            i === bibleSuggestionIdx
                              ? 'bg-primary text-primary-foreground'
                              : 'hover:bg-accent text-foreground'
                          }`}
                        >
                          {book}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <TranslationPicker
                  translations={availableTranslations}
                  value={scriptureTranslation}
                  className="shrink-0"
                  align="right"
                  onChange={newTid => {
                    setScriptureTranslation(newTid);
                    window.worshipsync.appState.set({ lastBibleTranslation: newTid }).catch(() => {});
                    if (!bibleBrowserResult) return;
                    const first = bibleBrowserResult.verses[0];
                    if (bibleBrowserHighlightedVerseNums.size > 0 && first) {
                      // In chapter view — refetch the same chapter in the new
                      // translation instead of collapsing back to the narrow result.
                      setBibleBrowserLoading(true);
                      setBibleBrowserError(null);
                      fetchBiblePassage(`${first.book_name} ${first.chapter}`, newTid, bibleApiKey)
                        .then(setBibleBrowserResult)
                        .catch(err => setBibleBrowserError(err instanceof Error ? err.message : "Failed to load chapter"))
                        .finally(() => setBibleBrowserLoading(false));
                    } else {
                      bibleBrowserSearch(bibleBrowserQuery, newTid, bibleBrowserCompareIds);
                    }
                  }}
                />
                <button
                  type="submit"
                  disabled={bibleBrowserLoading || !bibleBrowserQuery.trim()}
                  className="h-9 px-4 rounded-lg bg-primary text-primary-foreground text-sm font-semibold disabled:opacity-40 shrink-0 flex items-center gap-1.5 transition-opacity"
                >
                  {bibleBrowserLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Search"}
                </button>
              </form>

              {/* Recent passages as horizontal scrollable chips */}
              {recentScriptures.length > 0 && (
                <div className="flex items-center gap-1 mt-2.5">
                  <span className="text-[11px] font-semibold text-muted-foreground/50 shrink-0">Recent</span>
                  {recentCanScrollLeft && (
                    <button
                      onClick={() => scrollRecentChips(-1)}
                      title="Scroll left"
                      className="shrink-0 h-5 w-5 flex items-center justify-center rounded text-muted-foreground hover:text-foreground hover:bg-accent/40 transition-colors"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <div
                    ref={recentChipsRef}
                    onScroll={updateRecentScrollState}
                    className="flex items-center gap-1.5 overflow-x-auto scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                  >
                    {recentScriptures.slice(0, 10).map(r => {
                      const isActive = bibleBrowserQuery === r.query && scriptureTranslation === r.translationId && !!bibleBrowserResult;
                      return (
                        <button
                          key={r.query + r.translationId}
                          onClick={() => {
                            setBibleBrowserQuery(r.query);
                            setScriptureTranslation(r.translationId);
                            bibleBrowserSearch(r.query, r.translationId, bibleBrowserCompareIds);
                          }}
                          title={`${r.reference} · ${r.translationLabel}`}
                          className={`shrink-0 h-6 px-2.5 rounded-full text-xs font-medium border transition-colors whitespace-nowrap capitalize flex items-center gap-1.5 ${
                            isActive
                              ? 'bg-primary/15 text-primary border-primary/30'
                              : 'bg-muted/60 text-muted-foreground border-border/50 hover:text-foreground hover:bg-accent/40'
                          }`}
                        >
                          {r.reference}
                          <span className={`text-[10px] font-bold tracking-wide ${isActive ? 'opacity-75' : 'opacity-50'}`}>
                            {r.translationLabel}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  {recentCanScrollRight && (
                    <button
                      onClick={() => scrollRecentChips(1)}
                      title="Scroll right"
                      className="shrink-0 h-5 w-5 flex items-center justify-center rounded text-muted-foreground hover:text-foreground hover:bg-accent/40 transition-colors"
                    >
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              )}

              {/* Compare row */}
              <div className="flex items-center gap-2 mt-2.5 flex-wrap">
                <span className="text-[11px] font-semibold text-muted-foreground/60 shrink-0">Compare</span>
                {bibleBrowserCompareIds.map(cid => {
                  const label = availableTranslations.find(t => t.id === cid)?.label ?? cid.toUpperCase();
                  const isLoading = bibleBrowserCompareLoadingSet.has(cid);
                  return (
                    <span key={cid} className="inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full bg-primary/10 text-primary text-xs font-semibold">
                      {label}
                      {isLoading && <Loader2 className="h-3 w-3 animate-spin" />}
                      <button
                        onClick={() => removeCompareTranslation(cid)}
                        className="ml-0.5 leading-none opacity-50 hover:opacity-100 text-sm"
                      >×</button>
                    </span>
                  );
                })}
                {bibleBrowserCompareIds.length < 3 && (
                  <TranslationPicker
                    translations={availableTranslations.filter(t => t.id !== scriptureTranslation && !bibleBrowserCompareIds.includes(t.id))}
                    value=""
                    placeholder="+ Add translation"
                    align="left"
                    onChange={addCompareTranslation}
                  />
                )}
              </div>
            </div>

            {/* ─ Passage header + Add to Lineup ─ */}
            {bibleBrowserResult && (
              <div className="shrink-0 px-4 py-2.5 border-b border-border flex items-center justify-between gap-4 bg-card">
                <div className="min-w-0 flex items-baseline gap-2 flex-wrap">
                  <span className="text-sm font-semibold text-foreground truncate">{bibleBrowserResult.reference}</span>
                  <span className="text-xs text-muted-foreground shrink-0">
                    {translationDisplayName(availableTranslations.find(t => t.id === scriptureTranslation), scriptureTranslation)}
                    <span className="mx-1.5 opacity-40">·</span>
                    {bibleBrowserResult.verses.length}v
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {/* bibleBrowserResult.reference isn't usable here — bible-api.com expands even a
                      chapter-only query to its full verse range (e.g. "Ephesians 2:1-23"), so it
                      always contains ":". The literal query the operator typed is the only reliable
                      signal: no ":" (e.g. "Ephesians 2") means they already asked for the whole
                      chapter, so offering to re-fetch it is redundant — and re-fetching it would
                      also mark every verse "searched"/highlighted, which looks broken. */}
                  {bibleBrowserHighlightedVerseNums.size === 0 && bibleBrowserQuery.includes(":") && (
                    <button
                      onClick={readFullChapter}
                      disabled={bibleBrowserLoading}
                      title="Show the whole chapter with this passage highlighted"
                      className="h-7 px-3 rounded-lg border border-border text-muted-foreground text-xs font-semibold hover:bg-accent hover:text-foreground transition-colors flex items-center gap-1.5 disabled:opacity-50 disabled:pointer-events-none"
                    >
                      <BookOpen className="h-3.5 w-3.5" /> Read Full Chapter
                    </button>
                  )}
                  <button
                    onClick={async () => { await handleScriptureByRef(bibleBrowserQuery, scriptureTranslation); }}
                    className="h-7 px-3 rounded-lg bg-primary/10 border border-primary/20 text-primary text-xs font-semibold hover:bg-primary hover:text-primary-foreground transition-colors flex items-center gap-1.5"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add to Lineup
                  </button>
                </div>
              </div>
            )}

            {/* ─ Jump to verse — docked to the list it navigates, only in chapter view.
                "Chapter view" means either reached via Read Full Chapter (highlightedVerseNums
                gets populated then) or searched directly as a whole chapter (no ":" in the typed
                query) — same signal Read Full Chapter's own visibility uses, above. */}
            {(bibleBrowserHighlightedVerseNums.size > 0 || (!!bibleBrowserResult && !bibleBrowserQuery.includes(":"))) && (
              <div className="shrink-0 px-4 py-2 border-b border-border/60 bg-muted/20 flex items-center gap-1.5">
                <label htmlFor="bible-jump-verse-input" className="text-[11px] font-semibold text-muted-foreground/50 shrink-0">
                  Jump to verse
                </label>
                <input
                  id="bible-jump-verse-input"
                  type="number"
                  min={1}
                  value={jumpVerseInput}
                  onChange={e => setJumpVerseInput(e.target.value)}
                  onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); jumpToVerse(); } }}
                  placeholder="Verse #"
                  title="Jump to a verse in this chapter"
                  className="w-16 h-7 px-2 text-xs bg-input border border-border rounded-lg text-center focus:outline-none focus:ring-2 focus:ring-primary/30 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                />
                <button
                  onClick={jumpToVerse}
                  disabled={!jumpVerseInput.trim()}
                  className="h-7 px-2.5 rounded-lg border border-border text-muted-foreground text-xs font-semibold hover:bg-accent hover:text-foreground transition-colors disabled:opacity-40 disabled:pointer-events-none"
                >
                  Go
                </button>
              </div>
            )}

            {/* ─ Verse list (full width, no sidebar) ─ */}
            <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
              <div
                ref={verseListRef}
                className="flex-1 overflow-y-auto"
                onKeyDown={e => {
                  if (!bibleBrowserResult || bibleBrowserCompareIds.length > 0) return;
                  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
                  e.preventDefault();
                  const verses = bibleBrowserResult.verses;
                  const liveIdx = bibleBrowserProjectedRef
                    ? verses.findIndex(v => `${v.book_name} ${v.chapter}:${v.verse}` === bibleBrowserProjectedRef)
                    : -1;
                  const nextIdx = e.key === 'ArrowDown'
                    ? Math.min(liveIdx < 0 ? 0 : liveIdx + 1, verses.length - 1)
                    : Math.max(liveIdx - 1, 0);
                  if (nextIdx >= 0 && nextIdx < verses.length) {
                    const v = verses[nextIdx];
                    const r = `${v.book_name} ${v.chapter}:${v.verse}`;
                    projectBibleVerse(v, r, scriptureTranslation);
                    verseListRef.current?.querySelector<HTMLElement>(`[data-verse-ref="${CSS.escape(r)}"]`)?.focus();
                  }
                }}
              >
                {/* Empty state */}
                {!bibleBrowserResult && !bibleBrowserLoading && !bibleBrowserError && (
                  <div className="flex flex-col items-center justify-center h-full gap-3 text-muted-foreground px-8 py-12">
                    <BookOpen className="h-9 w-9 opacity-10" />
                    <div className="text-center space-y-1">
                      <p className="text-sm font-medium">Search for a passage</p>
                      <p className="text-xs opacity-50 leading-relaxed max-w-[200px]">Type a reference like "John 3:16" or "Romans 8:28–39"</p>
                    </div>
                  </div>
                )}

                {/* Loading */}
                {bibleBrowserLoading && (
                  <div className="flex items-center justify-center h-full">
                    <Loader2 className="h-5 w-5 animate-spin text-muted-foreground/30" />
                  </div>
                )}

                {/* Error */}
                {bibleBrowserError && (
                  <div className="flex flex-col items-center justify-center h-full gap-2 px-8">
                    <p className="text-sm font-medium text-destructive">Passage not found</p>
                    <p className="text-xs text-muted-foreground text-center">{bibleBrowserError}</p>
                  </div>
                )}

                {/* Results */}
                {bibleBrowserResult && (
                  <div
                    className={bibleBrowserCompareIds.length > 0 ? 'grid divide-x divide-border/30' : ''}
                    style={bibleBrowserCompareIds.length > 0
                      ? { gridTemplateColumns: `repeat(${1 + bibleBrowserCompareIds.length}, minmax(0, 1fr))` }
                      : undefined}
                  >
                    {/* Compare column headers */}
                    {bibleBrowserCompareIds.length > 0 && (
                      <>
                        <div className="sticky top-0 z-10 px-3 py-3 bg-card border-b border-border/40 min-w-0">
                          <span
                            className="text-sm font-semibold text-foreground/80 block truncate"
                            title={translationDisplayName(availableTranslations.find(t => t.id === scriptureTranslation), scriptureTranslation)}
                          >
                            {translationDisplayName(availableTranslations.find(t => t.id === scriptureTranslation), scriptureTranslation)}
                          </span>
                        </div>
                        {bibleBrowserCompareIds.map(cid => (
                          <div key={cid} className="sticky top-0 z-10 px-3 py-3 bg-card border-b border-border/40 min-w-0 flex items-center">
                            <span
                              className="text-sm font-semibold text-foreground/80 truncate"
                              title={translationDisplayName(availableTranslations.find(t => t.id === cid), cid)}
                            >
                              {translationDisplayName(availableTranslations.find(t => t.id === cid), cid)}
                            </span>
                            {bibleBrowserCompareLoadingSet.has(cid) && <Loader2 className="h-3 w-3 animate-spin shrink-0 ml-1.5" />}
                          </div>
                        ))}
                      </>
                    )}

                    {/* Verse rows */}
                    {bibleBrowserResult.verses.map((verse, vi) => {
                      const ref = `${verse.book_name} ${verse.chapter}:${verse.verse}`;
                      const isPrimaryLive = bibleBrowserProjectedRef === ref && bibleBrowserProjectedTranslation === scriptureTranslation;
                      const isAnyVerseProjected = bibleBrowserProjectedRef === ref;
                      const isSearched = bibleBrowserHighlightedVerseNums.has(verse.verse);

                      // Section heading (e.g. "Made Alive in Christ") attached by the API to the
                      // verse it precedes — rendered as its own full-width row ahead of that verse.
                      // Only ever present for keyed (API.Bible) translations; free translations
                      // never populate BibleApiVerse.heading.
                      const headingRow = verse.heading ? (
                        <div
                          key={`${ref}-heading`}
                          style={bibleBrowserCompareIds.length > 0 ? { gridColumn: '1 / -1' } : undefined}
                          className="px-4 pt-4 pb-1 text-[11px] font-bold uppercase tracking-wider text-primary/70"
                        >
                          {verse.heading}
                        </div>
                      ) : null;

                      return bibleBrowserCompareIds.length > 0 ? (
                        <React.Fragment key={ref}>
                          {headingRow}
                          {/* Primary verse cell */}
                          <div
                            data-verse-ref={ref}
                            tabIndex={-1}
                            style={isPrimaryLive ? { boxShadow: 'inset 3px 0 0 hsl(var(--primary))' } : isSearched ? { boxShadow: 'inset 3px 0 0 rgb(245 158 11 / 0.5)' } : undefined}
                            className={`group flex items-start gap-2.5 px-3 py-3.5 border-b border-border/20 transition-colors ${
                              isPrimaryLive ? 'bg-primary/8' : isSearched ? 'bg-amber-500/8' : isAnyVerseProjected ? 'bg-primary/3' : 'hover:bg-accent/10'
                            }`}
                          >
                            <span className="text-xs font-medium text-muted-foreground/50 tabular-nums w-5 text-right shrink-0 mt-[2px] select-none">{verse.verse}</span>
                            <p className="flex-1 text-[13px] leading-relaxed text-foreground">{verse.text.trim()}</p>
                            {isPrimaryLive ? (
                              <span className="shrink-0 self-start flex items-center gap-1 mt-[2px] px-1.5 py-0.5 rounded-full bg-red-500/10 border border-red-500/30 text-[9px] font-bold text-red-400 leading-none">
                                <span className="h-1.5 w-1.5 rounded-full bg-red-500 animate-pulse shrink-0" />
                                LIVE
                              </span>
                            ) : (
                              <button
                                onClick={() => projectBibleVerse(verse, ref, scriptureTranslation)}
                                className="shrink-0 self-start opacity-0 group-hover:opacity-100 h-6 px-2 rounded text-[11px] font-semibold bg-primary text-primary-foreground transition-opacity focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                              >
                                ▶
                              </button>
                            )}
                          </div>
                          {/* Compare verse cells */}
                          {bibleBrowserCompareIds.map(cid => {
                            const compareVerse = bibleBrowserCompareResults[cid]?.verses[vi];
                            const isLoading = bibleBrowserCompareLoadingSet.has(cid);
                            const isCompareLive = bibleBrowserProjectedRef === ref && bibleBrowserProjectedTranslation === cid;
                            return (
                              <div
                                key={cid}
                                style={isCompareLive ? { boxShadow: 'inset 3px 0 0 hsl(var(--primary))' } : isSearched ? { boxShadow: 'inset 3px 0 0 rgb(245 158 11 / 0.5)' } : undefined}
                                className={`group flex items-start gap-2.5 px-3 py-3.5 border-b border-border/20 transition-colors ${
                                  isCompareLive ? 'bg-primary/8' : isSearched ? 'bg-amber-500/8' : isAnyVerseProjected ? 'bg-primary/3' : 'hover:bg-accent/10'
                                }`}
                              >
                                <span className="text-xs font-medium text-muted-foreground/45 tabular-nums w-5 text-right shrink-0 mt-[2px] select-none">{verse.verse}</span>
                                <p className="flex-1 text-[13px] leading-relaxed text-foreground/70 italic">
                                  {compareVerse ? compareVerse.text.trim() : (isLoading ? '…' : '—')}
                                </p>
                                {isCompareLive ? (
                                  <span className="shrink-0 self-start flex items-center gap-1 mt-[2px] px-1.5 py-0.5 rounded-full bg-red-500/10 border border-red-500/30 text-[9px] font-bold text-red-400 leading-none">
                                    <span className="h-1.5 w-1.5 rounded-full bg-red-500 animate-pulse shrink-0" />
                                    LIVE
                                  </span>
                                ) : compareVerse ? (
                                  <button
                                    onClick={() => projectBibleVerse(compareVerse, ref, cid)}
                                    className="shrink-0 self-start opacity-0 group-hover:opacity-100 h-6 px-2 rounded text-[11px] font-semibold bg-primary text-primary-foreground transition-opacity focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                                  >
                                    ▶
                                  </button>
                                ) : null}
                              </div>
                            );
                          })}
                        </React.Fragment>
                      ) : (
                        <React.Fragment key={ref}>
                          {headingRow}
                          <div
                            data-verse-ref={ref}
                            tabIndex={-1}
                            style={isPrimaryLive ? { boxShadow: 'inset 3px 0 0 hsl(var(--primary))' } : isSearched ? { boxShadow: 'inset 3px 0 0 rgb(245 158 11 / 0.5)' } : undefined}
                            className={`group flex items-start gap-3 px-4 py-4 border-b border-border/15 last:border-0 transition-all ${
                              isPrimaryLive ? 'bg-primary/10' : isSearched ? 'bg-amber-500/8' : 'hover:bg-accent/15'
                            }`}
                          >
                            <span className="text-xs font-medium text-muted-foreground/50 tabular-nums w-5 text-right shrink-0 mt-[2px] select-none">{verse.verse}</span>
                            <p className="flex-1 text-sm leading-relaxed text-foreground">{verse.text.trim()}</p>
                            {isPrimaryLive ? (
                              <span className="shrink-0 self-start flex items-center gap-1 mt-0.5 px-2 py-1 rounded-full bg-red-500/10 border border-red-500/30 text-[10px] font-bold text-red-400 leading-none">
                                <span className="h-1.5 w-1.5 rounded-full bg-red-500 animate-pulse shrink-0" />
                                LIVE
                              </span>
                            ) : (
                              <button
                                onClick={() => projectBibleVerse(verse, ref, scriptureTranslation)}
                                className="shrink-0 self-start opacity-0 group-hover:opacity-100 h-7 px-3 mt-0.5 rounded-md text-xs font-semibold bg-primary text-primary-foreground transition-opacity focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                              >
                                ▶ Project
                              </button>
                            )}
                          </div>
                        </React.Fragment>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* ─ Verse navigation bar (purely navigational) ─ */}
              {(() => {
                if (!bibleBrowserResult || !bibleBrowserProjectedRef) return null;
                const verses = bibleBrowserResult.verses;
                const liveIdx = verses.findIndex(v => `${v.book_name} ${v.chapter}:${v.verse}` === bibleBrowserProjectedRef);
                if (liveIdx === -1) return null;
                const navigate = (delta: -1 | 1) => {
                  const nextIdx = liveIdx + delta;
                  if (nextIdx < 0 || nextIdx >= verses.length) return;
                  const primary = verses[nextIdx];
                  const ref = `${primary.book_name} ${primary.chapter}:${primary.verse}`;
                  const tid = bibleBrowserProjectedTranslation;
                  const compareVerse = tid && tid !== scriptureTranslation ? bibleBrowserCompareResults[tid]?.verses[nextIdx] : undefined;
                  const verse = compareVerse ?? primary;
                  projectBibleVerse(verse, ref, tid ?? scriptureTranslation);
                };
                const prevVerse = liveIdx > 0 ? verses[liveIdx - 1] : null;
                const nextVerse = liveIdx < verses.length - 1 ? verses[liveIdx + 1] : null;
                return (
                  <div className="shrink-0 border-t border-border bg-card/60 px-2 py-2 flex items-stretch gap-1">
                    <button
                      onClick={() => navigate(-1)}
                      disabled={!prevVerse}
                      className="flex-1 flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-accent disabled:opacity-25 transition-colors text-left min-w-0"
                    >
                      <ChevronLeft className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <div className="flex flex-col min-w-0">
                        <span className="text-[10px] font-semibold text-muted-foreground/60 tracking-wider leading-none mb-1">Prev Verse</span>
                        <span className="text-sm font-semibold text-foreground tabular-nums truncate leading-tight capitalize">
                          {prevVerse ? `${prevVerse.book_name} ${prevVerse.chapter}:${prevVerse.verse}` : '—'}
                        </span>
                      </div>
                    </button>
                    <div className="shrink-0 flex flex-col items-center justify-center px-2">
                      <span className="text-sm font-bold text-foreground tabular-nums">
                        {verses[liveIdx].chapter}:{verses[liveIdx].verse}
                      </span>
                      <span className="text-[10px] text-muted-foreground/50 tabular-nums">{liveIdx + 1} / {verses.length}</span>
                    </div>
                    <button
                      onClick={() => navigate(1)}
                      disabled={!nextVerse}
                      className="flex-1 flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-accent disabled:opacity-25 transition-colors justify-end min-w-0"
                    >
                      <div className="flex flex-col items-end min-w-0">
                        <span className="text-[10px] font-semibold text-muted-foreground/60 tracking-wider leading-none mb-1">Next Verse</span>
                        <span className="text-sm font-semibold text-foreground tabular-nums truncate leading-tight capitalize">
                          {nextVerse ? `${nextVerse.book_name} ${nextVerse.chapter}:${nextVerse.verse}` : '—'}
                        </span>
                      </div>
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                    </button>
                  </div>
                );
              })()}
            </div>
          </div>
        ) : currentSong?.itemType === "media" && /\.(mp4|webm|mov)$/i.test(currentSong.mediaPath ?? "") ? (
          /* ── Video media ── */
          (() => {
            const bg = currentSong.mediaPath!;
            const pct = videoDuration ? (videoCurrentTime / videoDuration) * 100 : 0;
            const fmt = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
            const ext = bg.split(".").pop()?.toUpperCase() ?? "VIDEO";

            const stopVideo = () => {
              window.worshipsync.slide.videoControl("stop");
              if (videoPreviewRef.current) { videoPreviewRef.current.pause(); videoPreviewRef.current.currentTime = 0; }
              videoTimerStoppedAtRef.current = null;
              setVideoPlaying(false); setVideoCurrentTime(0); setIsBlank(true);
              if (videoTimerRef.current) { clearInterval(videoTimerRef.current); videoTimerRef.current = null; }
            };
            const broadcastVideoNow = (seekTime?: number) => {
              const song = liveSongs[selectedSongIdxRef.current];
              if (!song) return;
              window.worshipsync.pwa?.broadcastVideoState?.({
                isPlaying: videoPlaying,
                currentTime: seekTime ?? videoPreviewRef.current?.currentTime ?? 0,
                duration: videoPreviewRef.current?.duration || videoDuration,
                lineupItemId: song.lineupItemId,
              });
            };
            const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => {
              if (!videoDuration) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const seekTo = Math.max(0, Math.min(videoDuration, ((e.clientX - rect.left) / rect.width) * videoDuration));
              if (videoPreviewRef.current) videoPreviewRef.current.currentTime = seekTo;
              setVideoCurrentTime(seekTo);
              window.worshipsync.slide.videoSeek(seekTo);
              broadcastVideoNow(seekTo);
            };
            const handleSkipVideo = (delta: number) => {
              const newTime = Math.max(0, Math.min(videoDuration, (videoPreviewRef.current?.currentTime ?? 0) + delta));
              if (videoPreviewRef.current) videoPreviewRef.current.currentTime = newTime;
              setVideoCurrentTime(newTime);
              window.worshipsync.slide.videoSeek(newTime);
              broadcastVideoNow(newTime);
            };
            const handlePlay = () => {
              // Pause audio singleton and suspend its context before video starts.
              // createMediaElementSource holds the audio output; suspending frees it
              // so the projection window's video can reclaim its audio pipeline.
              if (_audio.el && !_audio.el.paused) {
                _audio.el.pause();
                _audio.ctx?.suspend();
                setAudioPlaying(false);
                if (audioTimerRef.current) { clearInterval(audioTimerRef.current); audioTimerRef.current = null; }
                stopViz();
              }
              const preview = videoPreviewRef.current;
              const dur = preview?.duration ?? 0;
              setVideoDuration(dur); setVideoCurrentTime(0);
              window.worshipsync.slide.blank(false);
              window.worshipsync.slide.logo(false);
              window.worshipsync.slide.show({
                lines: [],
                songTitle: currentSong.title,
                sectionLabel: "",
                itemType: "media",
                slideIndex: 0,
                totalSlides: 1,
                lineupItemId: currentSong.lineupItemId,
                backgroundPath: bg,
                theme: {
                  fontFamily: DEFAULT_THEME.fontFamily,
                  fontSize: DEFAULT_THEME.fontSize,
                  fontWeight: DEFAULT_THEME.fontWeight,
                  textColor: DEFAULT_THEME.textColor,
                  textAlign: DEFAULT_THEME.textAlign,
                  textPosition: DEFAULT_THEME.textPosition,
                  overlayOpacity: 0,
                  textShadowOpacity: 0,
                  maxLinesPerSlide: DEFAULT_THEME.maxLinesPerSlide,
                  backgroundScaleMode: imgScaleMode,
                },
              });
              window.worshipsync.slide.videoLoop(videoLoop);
              setIsBlank(false);
              liveItemIdxRef.current = selectedSongIdx;
              window.worshipsync.slide.videoControl("play");
              if (preview) { preview.loop = videoLoop; preview.play().catch(() => {}); }
              setVideoPlaying(true);
              if (videoTimerRef.current) clearInterval(videoTimerRef.current);
              videoTimerRef.current = setInterval(() => setVideoCurrentTime(videoPreviewRef.current?.currentTime ?? 0), 250);
              window.worshipsync.pwa?.broadcastVideoState?.({ isPlaying: true, currentTime: 0, duration: dur, lineupItemId: currentSong.lineupItemId });
            };
            const handlePause = () => {
              window.worshipsync.slide.videoControl("pause");
              videoPreviewRef.current?.pause();
              setVideoPlaying(false);
              if (videoTimerRef.current) { clearInterval(videoTimerRef.current); videoTimerRef.current = null; }
              window.worshipsync.pwa?.broadcastVideoState?.({ isPlaying: false, currentTime: videoPreviewRef.current?.currentTime ?? 0, duration: videoPreviewRef.current?.duration || videoDuration, lineupItemId: currentSong.lineupItemId });
            };
            const handleResume = () => {
              const syncTime = videoPreviewRef.current?.currentTime ?? videoCurrentTime;
              // Ensure the slide is visible and projection is pre-positioned before playing.
              // This fixes blank→resume de-sync (projection remounts from 0 without a seek).
              window.worshipsync.slide.blank(false);
              setIsBlank(false);
              liveItemIdxRef.current = selectedSongIdx;
              window.worshipsync.slide.videoSeek(syncTime);
              window.worshipsync.slide.videoControl("play");
              videoPreviewRef.current?.play().catch(() => {});
              setVideoPlaying(true);
              if (videoTimerRef.current) clearInterval(videoTimerRef.current);
              videoTimerRef.current = setInterval(() => setVideoCurrentTime(videoPreviewRef.current?.currentTime ?? 0), 250);
              window.worshipsync.pwa?.broadcastVideoState?.({ isPlaying: true, currentTime: syncTime, duration: videoPreviewRef.current?.duration || videoDuration, lineupItemId: currentSong.lineupItemId });
            };
            // Expose to PWA command handler
            triggerVideoPlayRef.current   = handlePlay;
            triggerVideoResumeRef.current = handleResume;
            triggerVideoPauseRef.current  = handlePause;
            const handleToggleLoop = () => {
              const next = !videoLoop;
              setVideoLoop(next);
              if (videoPreviewRef.current) videoPreviewRef.current.loop = next;
              window.worshipsync.slide.videoLoop(next);
            };

            return (
              <>
                {/* Header */}
                <div className="px-5 py-3 border-b border-border bg-card flex items-center justify-between gap-4 shrink-0">
                  <div className="min-w-0">
                    <h1 className="text-base font-semibold truncate">{basenameOf(bg)}</h1>
                    <div className="flex items-center gap-2 text-xs text-muted-foreground mt-0.5">
                      <span>Video</span><span>·</span><span className="tabular-nums">{fmt(videoDuration)}</span><span>·</span><span>{ext}</span>
                    </div>
                    <p className="text-[10px] text-muted-foreground/60 truncate mt-0.5">{bg.substring(0, bg.lastIndexOf("/"))}</p>
                  </div>
                  <Button variant="secondary" size="sm" className="gap-1.5 h-8 text-xs shrink-0" onClick={() => setShowLibrary(true)}>
                    <RefreshCw className="h-3.5 w-3.5" /> Replace
                  </Button>
                </div>

                {/* Player body */}
                <div className="flex-1 flex flex-col min-h-0 bg-muted/20 overflow-hidden">

                  {/* Video preview — fills available height, browser preserves the video's native aspect ratio */}
                  <div className="flex-1 min-h-0 flex items-center justify-center p-4 pb-2">
                    <video
                      ref={videoPreviewRef}
                      src={`${toFileUrl(bg)}`}
                      className="rounded-xl border border-border shadow-lg bg-black"
                      style={{ maxWidth: "100%", maxHeight: "100%", display: "block" }}
                      muted playsInline preload="auto"
                      loop={videoLoop}
                      onLoadedMetadata={() => {
                        const v = videoPreviewRef.current;
                        if (!v) return;
                        setVideoDuration(v.duration);
                        if (videoPlaying) {
                          // Calculate where the projection currently is
                          const elapsed = videoTimerStoppedAtRef.current
                            ? (Date.now() - videoTimerStoppedAtRef.current) / 1000
                            : 0;
                          videoTimerStoppedAtRef.current = null;
                          const seekTo = Math.min(videoCurrentTime + elapsed, v.duration - 0.05);
                          v.currentTime = seekTo;
                          window.worshipsync.slide.videoSeek(seekTo);
                          v.play().catch(() => {});
                          if (videoTimerRef.current) clearInterval(videoTimerRef.current);
                          videoTimerRef.current = setInterval(() => setVideoCurrentTime(videoPreviewRef.current?.currentTime ?? 0), 250);
                        } else {
                          v.currentTime = videoCurrentTime || 0.001;
                        }
                      }}
                      onEnded={videoLoop ? undefined : stopVideo}
                    />
                  </div>

                  {/* Controls pinned to bottom */}
                  <div className="shrink-0 px-6 pb-5 flex flex-col gap-3 w-full max-w-2xl mx-auto">

                    {/* Seek bar + timestamps */}
                    <div className="flex flex-col gap-1.5">
                      <div className="relative flex items-center cursor-pointer group py-2" onClick={handleSeek}>
                        <div className="w-full h-1.5 bg-secondary rounded-full relative">
                          <div className="absolute left-0 top-0 h-full bg-primary rounded-full" style={{ width: `${pct}%` }} />
                          <div
                            className="absolute top-1/2 -translate-y-1/2 w-3.5 h-3.5 bg-white border-2 border-primary rounded-full shadow-md -translate-x-1/2 opacity-0 group-hover:opacity-100 transition-opacity"
                            style={{ left: `${pct}%` }}
                          />
                        </div>
                      </div>
                      <div className="flex justify-between text-[11px] text-muted-foreground tabular-nums px-0.5">
                        <span>{fmt(videoCurrentTime)}</span>
                        <span>{fmt(videoDuration)}</span>
                      </div>
                    </div>

                    {/* Transport controls */}
                    <div className="flex items-center justify-center gap-5">
                      <button onClick={() => handleSkipVideo(-videoDuration)} title="Skip to start" className="text-muted-foreground hover:text-foreground transition-colors">
                        <SkipBack className="h-5 w-5" />
                      </button>
                      <button onClick={() => handleSkipVideo(-10)} title="Back 10s" className="text-muted-foreground hover:text-foreground transition-colors text-[11px] font-bold w-8 text-center">
                        −10s
                      </button>
                      <button
                        onClick={videoPlaying ? handlePause : videoCurrentTime > 0.1 ? handleResume : handlePlay}
                        className="w-14 h-14 rounded-full bg-primary text-primary-foreground flex items-center justify-center hover:bg-primary/90 active:scale-95 transition-all shadow-lg"
                      >
                        {videoPlaying ? <Pause className="h-6 w-6 fill-current" /> : <Play className="h-6 w-6 fill-current ml-0.5" />}
                      </button>
                      <button onClick={() => handleSkipVideo(10)} title="Forward 10s" className="text-muted-foreground hover:text-foreground transition-colors text-[11px] font-bold w-8 text-center">
                        +10s
                      </button>
                      <button onClick={() => handleSkipVideo(videoDuration)} title="Skip to end" className="text-muted-foreground hover:text-foreground transition-colors">
                        <SkipForward className="h-5 w-5" />
                      </button>
                      <button
                        onClick={handleToggleLoop}
                        title={videoLoop ? "Loop on" : "Loop off"}
                        className={`transition-colors ${videoLoop ? "text-primary" : "text-muted-foreground hover:text-foreground"}`}
                      >
                        <Repeat className="h-5 w-5" />
                      </button>
                    </div>

                    <p className="text-center text-[11px] text-muted-foreground">
                      Preview plays here (muted) · Audio plays on the projection screen
                    </p>
                  </div>
                </div>
              </>
            );
          })()
        ) : currentSong?.itemType === "media" && /\.(mp3|wav|ogg|m4a|aac|flac)$/i.test(currentSong.mediaPath ?? "") ? (
          /* ── Audio media ── */
          (() => {
            const bg = currentSong.mediaPath!;
            const pct = audioDuration ? (audioCurrentTime / audioDuration) * 100 : 0;
            const fmt = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
            const ext = bg.split(".").pop()?.toUpperCase() ?? "AUDIO";
            const ensureAudio = () => {
              if (!audioRef.current) {
                if (_audio.el && _audio.path === bg) {
                  // Restore from singleton (same file, still alive)
                  audioRef.current = _audio.el;
                  audioContextRef.current = _audio.ctx;
                  analyserRef.current = _audio.analyser;
                } else {
                  // New file — tear down any previous singleton
                  if (_audio.el) { _audio.el.pause(); }
                  if (_audio.ctx) { _audio.ctx.close(); }
                  audioRef.current = new Audio(`${toFileUrl(bg)}`);
                  audioRef.current.loop = audioLoop;
                  audioRef.current.onloadedmetadata = () => setAudioDuration(audioRef.current?.duration ?? 0);
                  audioRef.current.onended = () => {
                    setAudioPlaying(false); setAudioCurrentTime(0);
                    if (audioTimerRef.current) { clearInterval(audioTimerRef.current); audioTimerRef.current = null; }
                    stopViz();
                    window.worshipsync.pwa?.broadcastAudioState?.({ isPlaying: false, currentTime: 0, duration: audioRef.current?.duration ?? 0, lineupItemId: currentSong.lineupItemId });
                  };
                  const ctx = new AudioContext();
                  const analyser = ctx.createAnalyser();
                  analyser.fftSize = 256;
                  ctx.createMediaElementSource(audioRef.current).connect(analyser);
                  analyser.connect(ctx.destination);
                  audioContextRef.current = ctx;
                  analyserRef.current = analyser;
                  // Save to singleton
                  _audio.el = audioRef.current;
                  _audio.ctx = ctx;
                  _audio.analyser = analyser;
                  _audio.path = bg;
                }
              }
              return audioRef.current;
            };
            const handlePlay = () => {
              window.worshipsync.slide.blank(true);
              setIsBlank(true);
              // Tell the confidence monitor what's playing without affecting projection
              window.worshipsync.slide.confidenceHint({
                lines: [],
                songTitle: currentSong.title,
                sectionLabel: "",
                itemType: "media",
                slideIndex: 0,
                totalSlides: 1,
                lineupItemId: currentSong.lineupItemId,
              });
              const audio = ensureAudio();
              setAudioPlaying(true);
              if (audioTimerRef.current) clearInterval(audioTimerRef.current);
              audioTimerRef.current = setInterval(() => setAudioCurrentTime(audioRef.current?.currentTime ?? 0), 100);
              // On Windows the AudioContext starts suspended; audio.play() must not
              // be called until the context is running or the output graph is silent.
              const ctx = audioContextRef.current;
              const startPlayback = () => {
                audio.play().catch(() => {});
                startViz();
                window.worshipsync.pwa?.broadcastAudioState?.({ isPlaying: true, currentTime: audioRef.current?.currentTime ?? 0, duration: audioRef.current?.duration || audioDuration, lineupItemId: currentSong.lineupItemId });
              };
              if (ctx && ctx.state !== 'running') {
                ctx.resume().then(startPlayback).catch(startPlayback);
              } else {
                startPlayback();
              }
            };
            const handlePause = () => {
              audioRef.current?.pause();
              // Suspend the context so it fully releases the audio device.
              // ctx.resume() is called before the next play() (see startPlayback below).
              _audio.ctx?.suspend();
              setAudioPlaying(false);
              if (audioTimerRef.current) { clearInterval(audioTimerRef.current); audioTimerRef.current = null; }
              stopViz();
              window.worshipsync.pwa?.broadcastAudioState?.({ isPlaying: false, currentTime: audioRef.current?.currentTime ?? 0, duration: audioRef.current?.duration || audioDuration, lineupItemId: currentSong.lineupItemId });
            };
            // Expose to PWA command handler
            triggerAudioPlayRef.current  = handlePlay;
            triggerAudioPauseRef.current = handlePause;
            const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => {
              if (!audioDuration || !audioRef.current) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const seekTo = Math.max(0, Math.min(audioDuration, ((e.clientX - rect.left) / rect.width) * audioDuration));
              audioRef.current.currentTime = seekTo;
              setAudioCurrentTime(seekTo);
              window.worshipsync.pwa?.broadcastAudioState?.({ isPlaying: audioPlaying, currentTime: seekTo, duration: audioRef.current.duration || audioDuration, lineupItemId: currentSong.lineupItemId });
            };
            const handleSkip = (delta: number) => {
              if (!audioRef.current) return;
              const newTime = Math.max(0, Math.min(audioDuration, audioRef.current.currentTime + delta));
              audioRef.current.currentTime = newTime;
              setAudioCurrentTime(newTime);
              window.worshipsync.pwa?.broadcastAudioState?.({ isPlaying: audioPlaying, currentTime: newTime, duration: audioRef.current.duration || audioDuration, lineupItemId: currentSong.lineupItemId });
            };
            const handleToggleLoop = () => { const next = !audioLoop; setAudioLoop(next); if (audioRef.current) audioRef.current.loop = next; };
            return (
              <>
                {/* Header */}
                <div className="px-5 py-3 border-b border-border bg-card flex items-center justify-between gap-4 shrink-0">
                  <div className="min-w-0">
                    <h1 className="text-base font-semibold truncate">{basenameOf(bg)}</h1>
                    <div className="flex items-center gap-2 text-xs text-muted-foreground mt-0.5">
                      <span>Audio</span><span>·</span><span className="tabular-nums">{fmt(audioDuration)}</span><span>·</span><span>{ext}</span>
                    </div>
                    <p className="text-[10px] text-muted-foreground/60 truncate mt-0.5">{bg.substring(0, bg.lastIndexOf("/"))}</p>
                  </div>
                  <Button variant="secondary" size="sm" className="gap-1.5 h-8 text-xs shrink-0" onClick={() => setShowLibrary(true)}>
                    <RefreshCw className="h-3.5 w-3.5" /> Replace
                  </Button>
                </div>

                {/* Player body */}
                <div className="flex-1 flex flex-col items-center justify-center p-8 bg-muted/20">
                  <div className="w-full max-w-2xl flex flex-col gap-6">

                    {/* Waveform — mirrored bars */}
                    <div className="relative rounded-xl overflow-hidden bg-black/70 border border-border/60" style={{ height: 160 }}>
                      <div className="absolute inset-0 flex items-center gap-[2px] px-4 py-5">
                        {waveformBars.map((v, wbi) => {
                          const h = Math.max(3, v * 100);
                          return (
                            <div key={wbi} className="flex-1 flex flex-col" style={{ height: "100%" }}>
                              {/* Top half — grows up from center */}
                              <div className="flex-1 flex flex-col justify-end">
                                <div className="w-full rounded-t-[1px] bg-primary" style={{ height: `${h}%`, opacity: 0.85 }} />
                              </div>
                              {/* Bottom half — mirror, shorter + more transparent */}
                              <div className="flex-1 flex flex-col justify-start">
                                <div className="w-full rounded-b-[1px] bg-primary" style={{ height: `${h * 0.55}%`, opacity: 0.35 }} />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Seek bar + timestamps */}
                    <div className="flex flex-col gap-1.5">
                      <div
                        className="relative flex items-center cursor-pointer group py-2"
                        onClick={handleSeek}
                      >
                        <div className="w-full h-1.5 bg-secondary rounded-full relative">
                          <div className="absolute left-0 top-0 h-full bg-primary rounded-full" style={{ width: `${pct}%` }} />
                          <div
                            className="absolute top-1/2 -translate-y-1/2 w-3.5 h-3.5 bg-white border-2 border-primary rounded-full shadow-md -translate-x-1/2 transition-opacity opacity-0 group-hover:opacity-100"
                            style={{ left: `${pct}%` }}
                          />
                        </div>
                      </div>
                      <div className="flex justify-between text-[11px] text-muted-foreground tabular-nums px-0.5">
                        <span>{fmt(audioCurrentTime)}</span>
                        <span>{fmt(audioDuration)}</span>
                      </div>
                    </div>

                    {/* Transport controls */}
                    <div className="flex items-center justify-center gap-5">
                      {/* Skip to start */}
                      <button
                        onClick={() => handleSkip(-audioDuration)}
                        title="Skip to start"
                        className="text-muted-foreground hover:text-foreground transition-colors"
                      >
                        <SkipBack className="h-5 w-5" />
                      </button>

                      {/* −10s */}
                      <button
                        onClick={() => handleSkip(-10)}
                        title="Back 10 seconds"
                        className="text-muted-foreground hover:text-foreground transition-colors text-[11px] font-bold w-8 text-center"
                      >
                        −10s
                      </button>

                      {/* Play / Pause */}
                      <button
                        onClick={audioPlaying ? handlePause : handlePlay}
                        className="w-14 h-14 rounded-full bg-primary text-primary-foreground flex items-center justify-center hover:bg-primary/90 active:scale-95 transition-all shadow-lg"
                      >
                        {audioPlaying
                          ? <Pause className="h-6 w-6 fill-current" />
                          : <Play className="h-6 w-6 fill-current ml-0.5" />}
                      </button>

                      {/* +10s */}
                      <button
                        onClick={() => handleSkip(10)}
                        title="Forward 10 seconds"
                        className="text-muted-foreground hover:text-foreground transition-colors text-[11px] font-bold w-8 text-center"
                      >
                        +10s
                      </button>

                      {/* Skip to end */}
                      <button
                        onClick={() => handleSkip(audioDuration)}
                        title="Skip to end"
                        className="text-muted-foreground hover:text-foreground transition-colors"
                      >
                        <SkipForward className="h-5 w-5" />
                      </button>

                      {/* Loop toggle */}
                      <button
                        onClick={handleToggleLoop}
                        title={audioLoop ? "Loop on" : "Loop off"}
                        className={`transition-colors ${audioLoop ? "text-primary" : "text-muted-foreground hover:text-foreground"}`}
                      >
                        <Repeat className="h-5 w-5" />
                      </button>
                    </div>

                    <p className="text-center text-[11px] text-muted-foreground">
                      Audio plays through this computer only · Nothing is shown on the projection screen
                    </p>
                  </div>
                </div>
              </>
            );
          })()
        ) : currentSong?.itemType === "media" ? (
          /* ── Image media ── */
          (() => {
            const imgPath = currentSong.mediaPath;
            const isLive = !isBlank && !isLogo && activeSlideIdx === 0 && liveItemIdxRef.current === selectedSongIdx;
            const previewObjectFit = imgScaleMode === "stretch" ? "fill" : imgScaleMode;
            return (
              <div className="flex-1 flex flex-col overflow-hidden">
                {/* Header */}
                <div className="px-5 py-3 border-b border-border bg-card shrink-0 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <ImageIcon className="h-4 w-4 text-muted-foreground shrink-0" />
                    <span className="text-sm font-semibold truncate">{currentSong.title}</span>
                  </div>
                  <span className="text-[11px] text-muted-foreground shrink-0">
                    {isLive ? "On screen" : "Not on screen"}
                  </span>
                </div>

                {/* Image preview — fills available space */}
                <div className="flex-1 flex items-center justify-center p-6 min-h-0 bg-background/50">
                  <div
                    className={`relative overflow-hidden rounded-xl border-2 w-full transition-all duration-200 ${
                      isLive
                        ? "border-red-500/70 shadow-[0_0_24px_rgba(239,68,68,0.18)]"
                        : "border-border"
                    }`}
                    style={{ aspectRatio: "16/9", maxHeight: "100%", background: "#000" }}
                  >
                    {imgPath ? (
                      <img
                        src={`${toFileUrl(imgPath)}`}
                        className="absolute inset-0 w-full h-full"
                        style={{ objectFit: previewObjectFit }}
                        alt=""
                      />
                    ) : (
                      <div className="absolute inset-0 flex items-center justify-center">
                        <ImageIcon className="h-12 w-12 text-muted-foreground" />
                      </div>
                    )}
                  </div>
                </div>

              </div>
            );
          })()
        ) : currentSong?.itemType === "media_collection" ? (
          /* ── Media Collection ──
               Image items: hero preview + thumbnail grid, matching the song/
               scripture layout. Video items: the same dedicated transport-
               controlled player as a standalone video lineup item (seek bar,
               skip, play/pause, loop) — reusing that item type's own shared
               state/refs so it's the exact same experience, not a copy.
               File list lives in the sidebar tree; auto-advance settings
               live in the right Controls Panel; reordering/removing items
               is done from the Builder screen. ── */
          (() => {
            const cfg = parseMediaCollection(currentSong.mediaCollection);
            const items = cfg.items;
            const idx = Math.min(mediaCollectionIndex, Math.max(0, items.length - 1));
            const path = items[idx] ?? null;
            const isVideo = !!path && /\.(mp4|webm|mov)$/i.test(path);
            const isLive = !isBlank && !isLogo && liveItemIdxRef.current === selectedSongIdx;

            const showCollectionItem = (i: number) => showCollectionItemAt(selectedSongIdx, i);
            showCollectionItemRef.current = showCollectionItem;

            if (isVideo && path) {
              /* ── Video item — full transport controls, same as a standalone video.
                   Selecting/browsing only PREVIEWS (loads paused, no projection) —
                   exactly like selecting a standalone video item does. Going live
                   requires an explicit Play, same as everywhere else in the app. ── */
              const bg = path;
              const isThisLive = isLive && liveMediaCollectionIndexRef.current === idx;
              const pct = videoDuration ? (videoCurrentTime / videoDuration) * 100 : 0;
              const fmt = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
              const ext = bg.split(".").pop()?.toUpperCase() ?? "VIDEO";

              const handlePause = () => {
                window.worshipsync.slide.videoControl("pause");
                videoPreviewRef.current?.pause();
                setVideoPlaying(false);
                if (videoTimerRef.current) { clearInterval(videoTimerRef.current); videoTimerRef.current = null; }
              };
              const handleResume = () => {
                window.worshipsync.slide.blank(false);
                setIsBlank(false);
                window.worshipsync.slide.videoControl("play");
                videoPreviewRef.current?.play().catch(() => {});
                setVideoPlaying(true);
                if (videoTimerRef.current) clearInterval(videoTimerRef.current);
                videoTimerRef.current = setInterval(() => setVideoCurrentTime(videoPreviewRef.current?.currentTime ?? 0), 250);
              };
              const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => {
                if (!videoDuration) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const seekTo = Math.max(0, Math.min(videoDuration, ((e.clientX - rect.left) / rect.width) * videoDuration));
                if (videoPreviewRef.current) videoPreviewRef.current.currentTime = seekTo;
                setVideoCurrentTime(seekTo);
                if (isThisLive) window.worshipsync.slide.videoSeek(seekTo);
              };
              const handleSkipVideo = (delta: number) => {
                const newTime = Math.max(0, Math.min(videoDuration, (videoPreviewRef.current?.currentTime ?? 0) + delta));
                if (videoPreviewRef.current) videoPreviewRef.current.currentTime = newTime;
                setVideoCurrentTime(newTime);
                if (isThisLive) window.worshipsync.slide.videoSeek(newTime);
              };
              const handleEnded = () => {
                if (cfg.autoAdvance) {
                  if (idx < items.length - 1) { showCollectionItem(idx + 1); return; }
                  if (cfg.loop) { showCollectionItem(0); return; }
                }
                setVideoPlaying(false);
                if (videoTimerRef.current) { clearInterval(videoTimerRef.current); videoTimerRef.current = null; }
              };
              triggerVideoPlayRef.current   = () => (isThisLive ? handleResume() : showCollectionItem(idx));
              triggerVideoResumeRef.current = handleResume;
              triggerVideoPauseRef.current  = handlePause;

              const goToItem = (i: number) => (isThisLive ? showCollectionItem(i) : previewCollectionItem(selectedSongIdx, i));

              return (
                <>
                  {/* Header */}
                  <div className="px-5 py-3 border-b border-border bg-card flex items-center justify-between gap-4 shrink-0">
                    <div className="min-w-0 flex items-center gap-2">
                      <button onClick={() => goToItem(idx - 1)} disabled={idx === 0 && !cfg.loop} title="Previous item" className="shrink-0 text-muted-foreground hover:text-foreground disabled:opacity-25 disabled:cursor-not-allowed transition-colors">
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      <div className="min-w-0">
                        <h1 className="text-base font-semibold truncate">{basenameOf(bg)}</h1>
                        <div className="flex items-center gap-2 text-xs text-muted-foreground mt-0.5">
                          <span>Video</span><span>·</span><span className="tabular-nums">{fmt(videoDuration)}</span><span>·</span><span>{ext}</span>
                          <span>·</span><span className="tabular-nums">{idx + 1} / {items.length}</span>
                        </div>
                      </div>
                      <button onClick={() => goToItem(idx + 1)} disabled={idx === items.length - 1 && !cfg.loop} title="Next item" className="shrink-0 text-muted-foreground hover:text-foreground disabled:opacity-25 disabled:cursor-not-allowed transition-colors">
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </div>
                    <span className="flex items-center gap-2 shrink-0">
                      {cfg.autoAdvance && (
                        <span className="text-[10px] font-bold text-primary bg-primary/10 px-1.5 py-0.5 rounded">AUTO</span>
                      )}
                      <span className="text-[11px] text-muted-foreground">{isThisLive ? "On screen" : "Not on screen"}</span>
                    </span>
                  </div>

                  {/* Player body */}
                  <div className="flex-1 flex flex-col min-h-0 bg-muted/20 overflow-hidden">
                    <div className="flex-1 min-h-0 flex items-center justify-center p-4 pb-2">
                      <video
                        ref={videoPreviewRef}
                        src={`${toFileUrl(bg)}`}
                        className="rounded-xl border border-border shadow-lg bg-black"
                        style={{ maxWidth: "100%", maxHeight: "100%", display: "block" }}
                        muted playsInline preload="auto" autoPlay={isThisLive}
                        onLoadedMetadata={() => setVideoDuration(videoPreviewRef.current?.duration ?? 0)}
                        onEnded={handleEnded}
                      />
                    </div>

                    <div className="shrink-0 px-6 pb-5 flex flex-col gap-3 w-full max-w-2xl mx-auto">
                      <div className="flex flex-col gap-1.5">
                        <div className="relative flex items-center cursor-pointer group py-2" onClick={handleSeek}>
                          <div className="w-full h-1.5 bg-secondary rounded-full relative">
                            <div className="absolute left-0 top-0 h-full bg-primary rounded-full" style={{ width: `${pct}%` }} />
                            <div
                              className="absolute top-1/2 -translate-y-1/2 w-3.5 h-3.5 bg-white border-2 border-primary rounded-full shadow-md -translate-x-1/2 opacity-0 group-hover:opacity-100 transition-opacity"
                              style={{ left: `${pct}%` }}
                            />
                          </div>
                        </div>
                        <div className="flex justify-between text-[11px] text-muted-foreground tabular-nums px-0.5">
                          <span>{fmt(videoCurrentTime)}</span>
                          <span>{fmt(videoDuration)}</span>
                        </div>
                      </div>

                      <div className="flex items-center justify-center gap-5">
                        <button onClick={() => handleSkipVideo(-videoDuration)} title="Skip to start" className="text-muted-foreground hover:text-foreground transition-colors">
                          <SkipBack className="h-5 w-5" />
                        </button>
                        <button onClick={() => handleSkipVideo(-10)} title="Back 10s" className="text-muted-foreground hover:text-foreground transition-colors text-[11px] font-bold w-8 text-center">
                          −10s
                        </button>
                        <button
                          onClick={!isThisLive ? () => showCollectionItem(idx) : (videoPlaying ? handlePause : handleResume)}
                          title={!isThisLive ? "Play — goes live on the projection screen" : videoPlaying ? "Pause" : "Resume"}
                          className="w-14 h-14 rounded-full bg-primary text-primary-foreground flex items-center justify-center hover:bg-primary/90 active:scale-95 transition-all shadow-lg"
                        >
                          {isThisLive && videoPlaying ? <Pause className="h-6 w-6 fill-current" /> : <Play className="h-6 w-6 fill-current ml-0.5" />}
                        </button>
                        <button onClick={() => handleSkipVideo(10)} title="Forward 10s" className="text-muted-foreground hover:text-foreground transition-colors text-[11px] font-bold w-8 text-center">
                          +10s
                        </button>
                        <button onClick={() => handleSkipVideo(videoDuration)} title="Skip to end" className="text-muted-foreground hover:text-foreground transition-colors">
                          <SkipForward className="h-5 w-5" />
                        </button>
                      </div>

                      <p className="text-center text-[11px] text-muted-foreground">
                        Preview plays here (muted) · Audio plays on the projection screen
                      </p>
                    </div>
                  </div>
                </>
              );
            }

            return (
              <div
                ref={centerPanelRef}
                className="flex-1 min-h-0 overflow-hidden"
                style={{ display: 'grid', gridTemplateRows: `${splitPct}fr 5px ${100 - splitPct}fr` }}
              >
                {/* LIVE Preview — fills top grid row, matches song/scripture hero */}
                <div className="flex flex-col overflow-hidden border-b border-border bg-card px-4 pt-3 pb-3 min-h-0">
                  <div className="flex items-center gap-2 mb-2 shrink-0">
                    <span className="flex h-2 w-2 relative shrink-0">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-500 opacity-60" />
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-red-500" />
                    </span>
                    <span className="text-[10px] font-black text-red-400 tracking-widest">LIVE — AUDIENCE VIEW</span>
                    <span className="flex-1" />
                    {items.length > 0 && <span className="text-[10px] font-medium text-muted-foreground bg-muted/60 px-1.5 py-0.5 rounded">{idx + 1} / {items.length}</span>}
                  </div>
                  <div className="flex-1 min-h-0 flex justify-center overflow-hidden">
                    <div className="relative overflow-hidden rounded-xl border-2 border-red-500/70 bg-black shadow-[0_0_24px_rgba(239,68,68,0.18)]" style={{ height: "100%", maxWidth: "100%", aspectRatio: "16/9" }}>
                      {path ? (
                        <img src={`${toFileUrl(path)}`} className="absolute inset-0 w-full h-full object-contain" alt="" />
                      ) : (
                        <div className="absolute inset-0 flex items-center justify-center">
                          <ImageIcon className="h-10 w-10 text-gray-600" />
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Draggable splitter — same one songs/scripture use */}
                <div
                  className="relative z-10 flex items-center justify-center cursor-row-resize bg-border hover:bg-primary/30 transition-colors select-none group"
                  onMouseDown={handleSplitterMouseDown}
                  onDoubleClick={handleSplitterDblClick}
                  title="Drag to resize · Double-click to reset"
                >
                  <div className="w-8 h-0.5 rounded-full bg-muted-foreground/25 group-hover:bg-primary/60 transition-colors" />
                </div>

                {/* Bottom section: header + thumbnail grid (click a tile = go live), same visual language as the song slide grid */}
                <div className="flex flex-col min-h-0 overflow-hidden">
                  <div className="shrink-0 px-4 py-2.5 border-b border-border bg-card flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Layers className="h-4 w-4 text-muted-foreground shrink-0" />
                      <h2 className="text-sm font-bold truncate max-w-[220px]">{currentSong.title}</h2>
                      {cfg.autoAdvance && (
                        <span className="shrink-0 text-[10px] font-bold text-primary bg-primary/10 px-1.5 py-0.5 rounded">AUTO</span>
                      )}
                    </div>
                    <span className="text-[10px] text-muted-foreground shrink-0">{isLive ? "On screen" : "Not on screen"}</span>
                  </div>
                  <div className="flex-1 overflow-y-auto p-3">
                    <div className="grid gap-x-3 gap-y-4" style={{ gridTemplateColumns: "repeat(auto-fill, 206px)" }}>
                      {items.map((p, i) => {
                        const vid = /\.(mp4|webm|mov)$/i.test(p);
                        const isActive = idx === i;
                        const isNextItem = idx >= 0 && i === idx + 1;
                        const isTileLive = liveItemIdxRef.current === selectedSongIdx && liveMediaCollectionIndexRef.current === i && !isBlank && !isLogo;
                        const filename = basenameOf(p) || p;
                        return (
                          <div key={`${p}-${i}`} className="flex flex-col gap-1.5">
                            <button
                              onClick={() => vid ? previewCollectionItem(selectedSongIdx, i) : showCollectionItem(i)}
                              className={`relative w-full overflow-hidden rounded-lg focus:outline-none transition-all duration-150 ${
                                isTileLive
                                  ? "ring-2 ring-red-500 scale-[1.015]"
                                  : isActive
                                  ? "ring-2 ring-primary/50"
                                  : isNextItem
                                  ? "ring-1 ring-green-500/60"
                                  : "ring-1 ring-transparent hover:ring-white/15"
                              }`}
                            >
                              <div className="w-full" style={{ paddingBottom: "56.25%" }} />
                              <div className="absolute inset-0 bg-black">
                                {vid ? (
                                  <video src={`${toFileUrl(p)}`} className="absolute inset-0 w-full h-full object-cover" muted preload="none" />
                                ) : (
                                  <img src={`${toFileUrl(p)}`} className="absolute inset-0 w-full h-full object-cover" alt="" />
                                )}
                                {isTileLive && (
                                  <span className="absolute top-1 right-1 text-[8px] font-black text-white bg-red-500 px-1 py-0.5 rounded leading-none">LIVE</span>
                                )}
                              </div>
                            </button>
                            <p className="text-[10px] text-muted-foreground truncate px-0.5">{i + 1}. {filename}</p>
                          </div>
                        );
                      })}
                    </div>
                    {items.length === 0 && (
                      <div className="flex flex-col items-center justify-center text-center px-8 py-12 gap-2">
                        <ImageIcon className="h-8 w-8 text-muted-foreground/20" />
                        <p className="text-sm text-muted-foreground/60">No items in this collection yet</p>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })()
        ) : currentSong?.itemType === "music_player" ? (
          /* ── Music Player — scans a folder, plays one file at a time, waveform on the
               live one. Reuses the same audio singleton/state as a standalone audio
               item, so it blanks the screen + reports to the confidence monitor the
               same way. ── */
          (() => {
            const dir = currentSong.musicPlayerDir;
            const pct = audioDuration ? (audioCurrentTime / audioDuration) * 100 : 0;
            const fmt = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

            const pickDir = async () => {
              const picked = await window.worshipsync.music.pickDirectory();
              if (picked) await setMusicPlayerDir(currentSong.lineupItemId, picked);
            };

            const stopCurrent = () => {
              audioRef.current?.pause();
              _audio.ctx?.suspend();
              setAudioPlaying(false);
              if (audioTimerRef.current) { clearInterval(audioTimerRef.current); audioTimerRef.current = null; }
              stopViz();
              window.worshipsync.pwa?.broadcastAudioState?.({ isPlaying: false, currentTime: audioRef.current?.currentTime ?? 0, duration: audioRef.current?.duration || audioDuration, lineupItemId: currentSong.lineupItemId, trackName: musicPlayerCurrentPath ? basenameOf(musicPlayerCurrentPath) : undefined });
            };

            const playSong = (path: string) => {
              window.worshipsync.slide.blank(true);
              setIsBlank(true);
              window.worshipsync.slide.confidenceHint({
                lines: [],
                songTitle: basenameOf(path),
                sectionLabel: "",
                itemType: "media",
                slideIndex: 0,
                totalSlides: 1,
                lineupItemId: currentSong.lineupItemId,
              });

              if (_audio.path !== path) {
                // Different file — tear down whatever was loaded before
                if (_audio.el) _audio.el.pause();
                if (_audio.ctx) _audio.ctx.close();
                const audio = new Audio(`${toFileUrl(path)}`);
                audio.onloadedmetadata = () => setAudioDuration(audio.duration ?? 0);
                audio.onended = () => {
                  setAudioPlaying(false); setAudioCurrentTime(0);
                  if (audioTimerRef.current) { clearInterval(audioTimerRef.current); audioTimerRef.current = null; }
                  stopViz();
                  window.worshipsync.pwa?.broadcastAudioState?.({ isPlaying: false, currentTime: 0, duration: audio.duration ?? 0, lineupItemId: currentSong.lineupItemId, trackName: basenameOf(path) });
                  // Auto-advance — look the finished track up fresh (not the stale
                  // closure array) so a shuffle mid-playback is respected.
                  const list = scannedSongsRef.current;
                  const idx = list.findIndex(s => s.path === path);
                  const next = idx >= 0 ? list[idx + 1] : undefined;
                  if (next) playSong(next.path);
                };
                const ctx = new AudioContext();
                const analyser = ctx.createAnalyser();
                analyser.fftSize = 256;
                ctx.createMediaElementSource(audio).connect(analyser);
                analyser.connect(ctx.destination);
                audioRef.current = audio;
                audioContextRef.current = ctx;
                analyserRef.current = analyser;
                _audio.el = audio; _audio.ctx = ctx; _audio.analyser = analyser; _audio.path = path;
                setMusicPlayerCurrentPath(path);
                setAudioCurrentTime(0);
                setAudioDuration(0);
              }

              setAudioPlaying(true);
              if (audioTimerRef.current) clearInterval(audioTimerRef.current);
              audioTimerRef.current = setInterval(() => setAudioCurrentTime(audioRef.current?.currentTime ?? 0), 100);
              const ctx = audioContextRef.current;
              const startPlayback = () => {
                audioRef.current?.play().catch(() => {});
                startViz();
                window.worshipsync.pwa?.broadcastAudioState?.({ isPlaying: true, currentTime: audioRef.current?.currentTime ?? 0, duration: audioRef.current?.duration || audioDuration, lineupItemId: currentSong.lineupItemId, trackName: basenameOf(path) });
              };
              if (ctx && ctx.state !== "running") { ctx.resume().then(startPlayback).catch(startPlayback); }
              else startPlayback();
            };

            const togglePlay = (path: string) => {
              if (musicPlayerCurrentPath === path && audioPlaying) stopCurrent();
              else playSong(path);
            };

            triggerAudioPlayRef.current = () => {
              // Nothing loaded yet (e.g. PWA operator hits Play before anything
              // was picked on desktop) — start from the top of the scanned folder.
              const path = musicPlayerCurrentPath ?? scannedSongsRef.current[0]?.path;
              if (path) playSong(path);
            };
            triggerAudioPauseRef.current = stopCurrent;
            triggerAudioSelectRef.current = playSong;

            const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => {
              if (!audioDuration || !audioRef.current) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const seekTo = Math.max(0, Math.min(audioDuration, ((e.clientX - rect.left) / rect.width) * audioDuration));
              audioRef.current.currentTime = seekTo;
              setAudioCurrentTime(seekTo);
              window.worshipsync.pwa?.broadcastAudioState?.({ isPlaying: audioPlaying, currentTime: seekTo, duration: audioRef.current.duration || audioDuration, lineupItemId: currentSong.lineupItemId, trackName: musicPlayerCurrentPath ? basenameOf(musicPlayerCurrentPath) : undefined });
            };

            const shufflePlaylist = () => {
              setScannedSongs(prev => {
                const arr = [...prev];
                for (let i = arr.length - 1; i > 0; i--) {
                  const j = Math.floor(Math.random() * (i + 1));
                  [arr[i], arr[j]] = [arr[j], arr[i]];
                }
                return arr;
              });
            };

            return (
              <div className="flex-1 flex flex-col overflow-hidden">
                <div className="px-5 py-3 border-b border-border bg-card flex items-center justify-between gap-4 shrink-0">
                  <div className="min-w-0">
                    <h1 className="text-base font-semibold truncate">{currentSong.title}</h1>
                    <p className="text-xs text-muted-foreground truncate mt-0.5">{dir || "No folder selected"}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {scannedSongs.length > 1 && (
                      <Button variant="secondary" size="sm" className="gap-1.5 h-8 text-xs" onClick={shufflePlaylist} title="Reshuffle playlist order">
                        <Shuffle className="h-3.5 w-3.5" /> Shuffle
                      </Button>
                    )}
                    <Button variant="secondary" size="sm" className="gap-1.5 h-8 text-xs" onClick={pickDir}>
                      <Folder className="h-3.5 w-3.5" /> {dir ? "Change Folder" : "Choose Folder"}
                    </Button>
                  </div>
                </div>

                <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
                  {!dir ? (
                    <div className="flex-1 flex flex-col items-center justify-center text-center px-8">
                      <Music2 className="h-12 w-12 text-muted-foreground/30 mb-4" />
                      <p className="text-sm text-muted-foreground mb-4">Choose a folder to scan for audio files</p>
                      <Button size="sm" className="gap-1.5" onClick={pickDir}><Folder className="h-3.5 w-3.5" /> Choose Folder</Button>
                    </div>
                  ) : scanningDir ? (
                    <div className="flex-1 flex items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
                  ) : scannedSongs.length === 0 ? (
                    <div className="flex-1 flex flex-col items-center justify-center text-center px-8">
                      <Music2 className="h-12 w-12 text-muted-foreground/30 mb-4" />
                      <p className="text-sm text-muted-foreground">No audio files found in this folder</p>
                    </div>
                  ) : (
                    <>
                      {musicPlayerCurrentPath && (
                        <div className="p-5 border-b border-border bg-muted/10 shrink-0 flex justify-center">
                          <div className="w-full max-w-2xl">
                            <div className="flex items-center gap-2 mb-2">
                              <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${audioPlaying ? "bg-red-500 animate-pulse" : "bg-muted-foreground/25"}`} />
                              <p className="text-xs font-semibold text-foreground truncate">{basenameOf(musicPlayerCurrentPath)}</p>
                            </div>
                            <div className="relative rounded-xl overflow-hidden bg-black/70 border border-border/60 cursor-pointer" style={{ height: 100 }} onClick={handleSeek}>
                              <div className="absolute inset-0 flex items-center gap-[2px] px-4 py-4">
                                {waveformBars.map((v, wi) => {
                                  const h = Math.max(3, v * 100);
                                  return (
                                    <div key={wi} className="flex-1 flex flex-col" style={{ height: "100%" }}>
                                      <div className="flex-1 flex flex-col justify-end"><div className="w-full rounded-t-[1px] bg-primary" style={{ height: `${h}%`, opacity: 0.85 }} /></div>
                                      <div className="flex-1 flex flex-col justify-start"><div className="w-full rounded-b-[1px] bg-primary" style={{ height: `${h * 0.55}%`, opacity: 0.35 }} /></div>
                                    </div>
                                  );
                                })}
                              </div>
                              <div className="absolute left-0 top-0 h-full bg-white/5" style={{ width: `${pct}%` }} />
                            </div>
                            <div className="flex justify-between text-[10px] text-muted-foreground tabular-nums mt-1 px-0.5">
                              <span>{fmt(audioCurrentTime)}</span><span>{fmt(audioDuration)}</span>
                            </div>
                          </div>
                        </div>
                      )}

                      <div className="flex-1 overflow-y-auto p-2">
                        {scannedSongs.map(song => {
                          const isCurrent = musicPlayerCurrentPath === song.path;
                          const isPlaying = isCurrent && audioPlaying;
                          return (
                            <button
                              key={song.path}
                              onClick={() => togglePlay(song.path)}
                              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg mb-0.5 text-left transition-colors ${isCurrent ? "bg-primary/10" : "hover:bg-accent/50"}`}
                            >
                              <div className={`h-8 w-8 shrink-0 rounded-full flex items-center justify-center ${isCurrent ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>
                                {isPlaying ? <Pause className="h-3.5 w-3.5 fill-current" /> : <Play className="h-3.5 w-3.5 fill-current ml-0.5" />}
                              </div>
                              <span className={`flex-1 min-w-0 truncate text-sm ${isCurrent ? "text-primary font-medium" : "text-foreground"}`}>{song.filename}</span>
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>
              </div>
            );
          })()
        ) : currentSong ? (
          /* ── Song / Scripture — hero LIVE preview layout ── */
          <div
            ref={centerPanelRef}
            className="flex-1 min-h-0 overflow-hidden"
            style={{ display: 'grid', gridTemplateRows: `${splitPct}fr 5px ${100 - splitPct}fr` }}
          >
            {/* LIVE Preview — fills top grid row */}
            <div className="flex flex-col overflow-hidden border-b border-border bg-card px-4 pt-3 pb-3 min-h-0">
              <div className="flex items-center gap-2 mb-2 shrink-0">
                <span className="flex h-2 w-2 relative shrink-0">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-500 opacity-60" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-red-500" />
                </span>
                <span className="text-[10px] font-black text-red-400 tracking-widest">LIVE — AUDIENCE VIEW</span>
                <span className="flex-1" />
                {currentSlide && <span className="text-[10px] font-medium text-muted-foreground bg-muted/60 px-1.5 py-0.5 rounded">{currentSlide.sectionLabel}</span>}
              </div>
              <div className="flex-1 min-h-0 flex justify-center overflow-hidden">
              <div className="relative overflow-hidden rounded-xl border-2 border-red-500/70 bg-black shadow-[0_0_24px_rgba(239,68,68,0.18)]" style={{ height: "100%", maxWidth: "100%", aspectRatio: "16/9", containerType: "inline-size" }}>
                {!isLogo && effectiveBg && currentSlide && !isBlank && (
                  effectiveBg.startsWith("color:") ? (
                    <div className="absolute inset-0" style={{ background: effectiveBg.replace("color:", "") }} />
                  ) : /\.(mp4|webm|mov)$/i.test(effectiveBg) ? (
                    // This pane only ever shows Song/Scripture slides (Media/Media Collection
                    // items render their own layout above) — a video background here is always
                    // a motion background, never operator-controlled content, so it always
                    // autoplays/loops/mutes and always gets the readability overlay, matching
                    // ProjectionWindow's BackgroundLayer.
                    <>
                      <video key={effectiveBg} src={`${toFileUrl(effectiveBg)}`} className="absolute inset-0 w-full h-full object-cover" autoPlay loop muted playsInline />
                      <div className="absolute inset-0" style={{ background: `rgba(0,0,0,${effectiveTheme.overlayOpacity / 100})` }} />
                    </>
                  ) : (
                    <>
                      <img src={`${toFileUrl(effectiveBg)}`} className="absolute inset-0 w-full h-full object-cover" alt="" />
                      <div className="absolute inset-0" style={{ background: `rgba(0,0,0,${effectiveTheme.overlayOpacity / 100})` }} />
                    </>
                  )
                )}
                {isLogo ? (
                  <div className="absolute inset-0 bg-black flex items-center justify-center">
                    <span style={{ fontFamily: "Montserrat, sans-serif", fontWeight: 700, color: "rgba(255,255,255,0.15)", letterSpacing: "-0.03em", fontSize: 14 }}>
                      WorshipSync
                    </span>
                  </div>
                ) : currentSlide && !isBlank ? (
                  currentSlide.sectionType === "verse" && currentSong?.itemType === "scripture" ? (() => {
                    const refPos = scriptureRefPosition ?? 'bottom-right'
                    const refEl = !isTextCleared && refPos !== 'hidden' ? (
                      <p className={`font-semibold relative z-10 shrink-0 truncate ${refPos === 'bottom-center' ? 'text-center' : refPos === 'top' ? 'text-left' : 'text-right'}`}
                        style={{ fontSize: "2.2cqw", color: "rgba(255,255,255,0.65)", fontFamily: effectiveTheme.fontFamily }}>
                        {currentSlide.sectionLabel}
                      </p>
                    ) : null
                    return (
                      <div className="absolute inset-0 flex flex-col px-3 pt-2 pb-1.5">
                        {refPos === 'top' && refEl}
                        <div className="flex-1 flex items-center justify-center min-h-0">
                          <p className={`${scriptureTextAlign === 'left' ? 'text-left' : 'text-center'} font-bold leading-snug whitespace-pre-wrap relative z-10 w-full`}
                            style={{ fontSize: "4.5cqw", color: effectiveTheme.textColor, fontFamily: effectiveTheme.fontFamily }}>
                            {isTextCleared ? "" : currentSlide.lines.join("\n")}
                          </p>
                        </div>
                        {refPos !== 'top' && refEl}
                      </div>
                    )
                  })() : (
                    <div className="absolute inset-0 flex items-center justify-center px-3">
                      <p className="text-center font-bold leading-snug whitespace-pre-wrap relative z-10 w-full"
                        style={{ fontSize: "5cqw", color: effectiveTheme.textColor, fontFamily: effectiveTheme.fontFamily, textAlign: effectiveTheme.textAlign, textShadow: effectiveTheme.textShadowOpacity > 0 ? `0 1px 3px rgba(0,0,0,${effectiveTheme.textShadowOpacity / 100})` : "none" }}>
                        {isTextCleared ? "" : currentSlide.lines.join("\n")}
                      </p>
                    </div>
                  )
                ) : (
                  <div className="absolute inset-0 flex items-center justify-center">
                    <MonitorOff className="h-5 w-5 text-gray-600" />
                  </div>
                )}
              </div>
              </div>{/* end flex justify-center */}
              {/* Slide text readout — shows exactly what's projected */}
              {currentSlide && !isBlank && !isLogo && currentSlide.sectionType !== "blank" && (
                <div className="mt-1 px-1 min-h-[1.4rem] shrink-0 flex items-center justify-center">
                  <p className="text-center text-[11px] font-medium text-zinc-400 leading-snug line-clamp-1 whitespace-pre-wrap">
                    {isTextCleared ? <span className="italic text-zinc-600">Text cleared</span> : currentSlide.lines.filter(Boolean).join(" · ")}
                  </p>
                </div>
              )}
              {(isBlank || isLogo) && (
                <div className="mt-1 px-1 min-h-[1.4rem] shrink-0 flex items-center justify-center">
                  <p className="text-[11px] font-semibold text-amber-500/70 italic">
                    {isBlank ? "Screen is blank" : "Logo showing"}
                  </p>
                </div>
              )}
            </div>

            {/* Draggable splitter */}
            <div
              className="relative z-10 flex items-center justify-center cursor-row-resize bg-border hover:bg-primary/30 transition-colors select-none group"
              onMouseDown={handleSplitterMouseDown}
              onDoubleClick={handleSplitterDblClick}
              title="Drag to resize · Double-click to reset"
            >
              <div className="w-8 h-0.5 rounded-full bg-muted-foreground/25 group-hover:bg-primary/60 transition-colors" />
            </div>

            {/* Bottom section: song header + slide grid */}
            <div className="flex flex-col min-h-0 overflow-hidden">

            {/* Song header + section tabs */}
            <div className="shrink-0 px-4 py-2.5 border-b border-border bg-card flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
                <h2 className="text-sm font-bold truncate max-w-[160px]">{currentSong.title}</h2>
                <div className="flex gap-1 flex-wrap">
                  {sectionTabs.map(tab => (
                    <button
                      key={tab.sectionId}
                      onClick={() => sendSlide(selectedSongIdx, tab.firstSlideIdx)}
                      title={tab.fullLabel}
                      className={`text-[10px] font-bold px-2.5 py-1 rounded-full leading-none transition-all duration-150 whitespace-nowrap ${
                        activeSectionId === tab.sectionId
                          ? "bg-red-500 text-white shadow-[0_0_8px_rgba(239,68,68,0.45)]"
                          : "bg-muted/80 text-muted-foreground hover:bg-muted hover:text-foreground"
                      }`}
                    >
                      {tab.fullLabel.length <= 8 ? tab.fullLabel : tab.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {activeSlideIdx >= 0 && currentSong.slides.length > 1 && (
                  <span className="text-[10px] tabular-nums text-muted-foreground bg-muted px-2 py-0.5 rounded-full">
                    {activeSlideIdx + 1} / {currentSong.slides.filter(s => s.sectionType !== "blank").length}
                  </span>
                )}
                {currentSong.itemType === "song" && (
                  <Button size="sm" className="h-7 text-xs gap-1 px-2" onClick={handleOpenEditLyrics}>
                    <Pencil className="h-3 w-3" /> Lyrics
                  </Button>
                )}
              </div>
            </div>

            {/* Slide grid */}
            <div ref={slideGridRef} className="flex-1 overflow-y-auto p-3">
              <div className="grid gap-x-3 gap-y-4" style={{ gridTemplateColumns: "repeat(auto-fill, 206px)" }}>
                {currentSong.slides.map((slide, i) => {
                  const isActive = activeSlideIdx === i;
                  const isNextSlide = activeSlideIdx >= 0 && i === activeSlideIdx + 1;
                  const bg = resolveBg(currentSong);
                  return (
                    <div key={i} data-slide-idx={i} className="flex flex-col gap-1.5">
                      {/* Thumbnail tile — border color signals state */}
                      <button
                        onClick={(e) => { e.currentTarget.blur(); sendSlide(selectedSongIdx, i); }}
                        className={`relative w-full overflow-hidden rounded-lg focus:outline-none transition-all duration-150 ${
                          isActive
                            ? "ring-2 ring-red-500 scale-[1.015]"
                            : isNextSlide
                            ? "ring-1 ring-green-500/60"
                            : "ring-1 ring-transparent hover:ring-white/15"
                        }`}
                        style={{ outline: "none" }}
                      >
                        <div className="w-full" style={{ paddingBottom: "56.25%" }} />
                        <div className="absolute inset-0">
                          {/* Background */}
                          {bg && slide.sectionType !== "blank" ? (
                            bg.startsWith("color:") ? (
                              <div className="absolute inset-0" style={{ background: bg.replace("color:", "") }} />
                            ) : /\.(mp4|webm|mov)$/i.test(bg) ? (
                              // Every slide in this grid shares the same song-level background,
                              // so autoplaying it per-tile would mean N simultaneous decoded
                              // copies of the same video (a song can have 15-20+ slides) — instead,
                              // preload="metadata" shows a real representative frame per tile
                              // (fixing the previous blank/black thumbnail) without that cost.
                              // Still gets the same readability overlay images get.
                              <>
                                <video key={bg} src={`${toFileUrl(bg)}`} className="absolute inset-0 w-full h-full object-cover" muted preload="metadata" />
                                <div className="absolute inset-0" style={{ background: `rgba(0,0,0,${effectiveTheme.overlayOpacity / 100})` }} />
                              </>
                            ) : (
                              <>
                                <img src={`${toFileUrl(bg)}`} className="absolute inset-0 w-full h-full object-cover" alt="" />
                                <div className="absolute inset-0" style={{ background: `rgba(0,0,0,${effectiveTheme.overlayOpacity / 100})` }} />
                              </>
                            )
                          ) : (
                            <div className="absolute inset-0 bg-black" />
                          )}

                          {slide.sectionType === "verse" && currentSong.itemType === "scripture" ? (() => {
                            const refPos = scriptureRefPosition ?? 'bottom-right'
                            const refEl = refPos !== 'hidden' ? (
                              <p className={`text-[9px] font-semibold relative z-10 shrink-0 truncate ${refPos === 'bottom-center' ? 'text-center' : refPos === 'top' ? 'text-left' : 'text-right'}`}
                                style={{ color: "rgba(255,255,255,0.6)", fontFamily: effectiveTheme.fontFamily }}>
                                {slide.sectionLabel}
                              </p>
                            ) : null
                            return (
                              <div className="absolute inset-0 flex flex-col px-2 pt-2 pb-1.5">
                                {refPos === 'top' && refEl}
                                <div className="flex-1 flex items-center justify-center min-h-0">
                                  <p className={`${scriptureTextAlign === 'left' ? 'text-left' : 'text-center'} font-bold text-[10px] leading-snug whitespace-pre-wrap relative z-10`}
                                    style={{ color: effectiveTheme.textColor, fontFamily: effectiveTheme.fontFamily }}>
                                    {slide.lines.join("\n")}
                                  </p>
                                </div>
                                {refPos !== 'top' && refEl}
                              </div>
                            )
                          })() : (
                            <div className="absolute inset-0 flex items-center justify-center px-2">
                              <p className="relative z-10 text-center font-bold text-[11px] leading-snug whitespace-pre-wrap"
                                style={{ color: effectiveTheme.textColor, fontFamily: effectiveTheme.fontFamily, textShadow: effectiveTheme.textShadowOpacity > 0 ? `0 1px 3px rgba(0,0,0,${effectiveTheme.textShadowOpacity / 100})` : "none" }}>
                                {slide.sectionType === "blank" ? "" : slide.lines.join("\n")}
                              </p>
                            </div>
                          )}
                        </div>
                      </button>

                      {/* Caption row — below the tile */}
                      <div className="flex items-center justify-between gap-1 px-0.5">
                        <span className={`text-[11px] font-medium truncate leading-none ${
                          isActive ? "text-red-400" : isNextSlide ? "text-green-400" : "text-muted-foreground/70"
                        }`}>
                          {slide.sectionLabel}
                        </span>
                        {isActive && (
                          <span className="flex items-center gap-1 shrink-0">
                            <span className="h-1.5 w-1.5 rounded-full bg-red-500 animate-pulse" />
                            <span className="text-[9px] font-bold text-red-400 leading-none">LIVE</span>
                          </span>
                        )}
                        {isNextSlide && (
                          <span className="text-[9px] font-semibold text-green-400 leading-none shrink-0">NEXT</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
            </div>
          </div>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 px-8 text-center">
            <div className="h-12 w-12 rounded-2xl bg-muted/60 flex items-center justify-center mb-1">
              <MonitorOff className="h-6 w-6 text-muted-foreground/40" />
            </div>
            <div>
              <p className="text-[13px] font-semibold text-foreground/70">Select an item to present</p>
              <p className="text-[11px] text-muted-foreground mt-1">Click any item in the lineup on the left</p>
            </div>
            {liveSongs.length > 0 && (
              <button
                onClick={() => jumpToItem(0)}
                className="mt-1 text-[12px] font-medium text-primary hover:text-primary/80 transition-colors flex items-center gap-1.5"
              >
                <Play className="h-3 w-3" /> Start with first item
              </button>
            )}
          </div>
        )}
      </div>

      {/* ═════ RIGHT: Controls Panel (272px) ═════ */}
      <div className="w-[272px] shrink-0 border-l border-border flex flex-col bg-card overflow-hidden">

        {/* ── Zone 1: TO BLACK — primary safety button, hero size ── */}
        <div className="p-3 pb-2 shrink-0">
          {isBlank ? (
            <button
              onClick={() => {
                if (activeSlideIdx >= 0) sendSlide(selectedSongIdx, activeSlideIdx);
                else { window.worshipsync.slide.blank(false); setIsBlank(false); }
              }}
              className="w-full py-4 rounded-xl text-sm font-black uppercase tracking-wide flex items-center justify-center gap-3 transition-all duration-150
                         bg-amber-500/10 border-2 border-amber-400/50 text-amber-300
                         hover:bg-amber-500/20 hover:border-amber-400/70 active:scale-[0.98]
                         shadow-[0_0_20px_rgba(251,191,36,0.12)]"
            >
              <span className="flex h-2.5 w-2.5 relative shrink-0">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-60" />
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-amber-400" />
              </span>
              <span>Screen Blanked</span>
              <span className="ml-auto text-[10px] font-bold bg-amber-500/15 text-amber-400/80 px-1.5 py-0.5 rounded-md">[B]</span>
            </button>
          ) : (
            <button
              onClick={toBlack}
              className="w-full py-4 rounded-xl text-sm font-black uppercase tracking-wide flex items-center justify-center gap-3 transition-all duration-150
                         bg-zinc-900 border-2 border-zinc-700 text-zinc-200
                         hover:bg-zinc-800 hover:border-zinc-500 hover:text-white active:scale-[0.98]
                         hover:shadow-[0_0_16px_rgba(239,68,68,0.12)]"
            >
              <MonitorOff className="h-4.5 w-4.5 shrink-0" />
              <span>To Black</span>
              <span className="ml-auto text-[10px] font-normal text-zinc-500">[B]</span>
            </button>
          )}
        </div>

        {/* ── Zone 2: Quick Actions — context-sensitive ── */}
        <div className="px-3 pb-3 border-b border-border shrink-0">
          {(currentSong?.itemType === "song" || currentSong?.itemType === "scripture" || currentSong?.itemType === "announcement" || currentSong?.itemType === "bible" || currentSong?.itemType === "custom_text" || !currentSong) ? (
            <div className="grid grid-cols-3 gap-1.5">
              <button
                onClick={clearText}
                className={`py-2 px-2 rounded-lg text-[11px] font-semibold border transition-all duration-150 text-center active:scale-[0.97] ${isTextCleared ? "bg-primary/15 text-primary border-primary/35 shadow-[0_0_8px_rgba(139,92,246,0.15)]" : "bg-muted/40 border-border/60 hover:bg-muted hover:text-foreground text-muted-foreground"}`}
              >
                {isTextCleared ? "Restore" : "Clear Text"}
              </button>
              <button
                onClick={clearAll}
                className="py-2 px-2 rounded-lg text-[11px] font-semibold border border-border/60 bg-muted/40 hover:bg-muted hover:text-foreground text-muted-foreground transition-all duration-150 text-center active:scale-[0.97]"
              >
                Clear All
              </button>
              <button
                onClick={() => {
                  if (isLogo) {
                    window.worshipsync.slide.logo(false);
                    setIsLogo(false);
                    window.worshipsync.slide.blank(true);
                    setIsBlank(true);
                  } else {
                    showLogo();
                  }
                }}
                className={`py-2 px-2 rounded-lg text-[11px] font-semibold border transition-all duration-150 text-center active:scale-[0.97] ${isLogo ? "bg-amber-500/15 text-amber-400 border-amber-500/35" : "bg-muted/40 border-border/60 hover:bg-muted hover:text-foreground text-muted-foreground"}`}
              >
                {isLogo ? "Hide Logo" : "Logo"}
              </button>
            </div>
          ) : (
            <button
              onClick={() => {
                if (isLogo) {
                  window.worshipsync.slide.logo(false);
                  setIsLogo(false);
                  window.worshipsync.slide.blank(true);
                  setIsBlank(true);
                } else {
                  showLogo();
                }
              }}
              className={`w-full py-2 px-2 rounded-lg text-[11px] font-semibold border transition-all duration-150 text-center active:scale-[0.97] ${isLogo ? "bg-amber-500/15 text-amber-400 border-amber-500/35" : "bg-muted/40 border-border/60 hover:bg-muted hover:text-foreground text-muted-foreground"}`}
            >
              {isLogo ? "Hide Logo" : "Logo"}
            </button>
          )}
        </div>

        {/* ── Zone 3: Item Navigation — shows what you're jumping to ── */}
        {(() => {
          let prevIdx = selectedSongIdx - 1;
          while (prevIdx >= 0 && liveSongs[prevIdx]?.itemType === "section") prevIdx--;
          let nextIdx = selectedSongIdx + 1;
          while (nextIdx < liveSongs.length && liveSongs[nextIdx]?.itemType === "section") nextIdx++;
          const prevItem = prevIdx >= 0 ? liveSongs[prevIdx] : null;
          const nextItem = nextIdx < liveSongs.length ? liveSongs[nextIdx] : null;
          return (
            <div className="px-3 py-2.5 border-b border-border shrink-0">
              <div className="flex gap-1.5">
                <button
                  onClick={goPrevSong}
                  disabled={!prevItem}
                  title={prevItem?.title}
                  className="flex-1 flex items-center gap-1 py-2 px-2 rounded-lg text-xs font-semibold border border-border/70 bg-muted/40 text-muted-foreground hover:bg-muted hover:text-foreground transition-all duration-150 disabled:opacity-25 disabled:cursor-not-allowed active:scale-[0.97] min-w-0"
                >
                  <SkipBack className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{prevItem?.title ?? "—"}</span>
                </button>
                <button
                  onClick={goNextSong}
                  disabled={!nextItem}
                  title={nextItem?.title}
                  className="flex-1 flex items-center justify-end gap-1 py-2 px-2 rounded-lg text-xs font-semibold border border-border/70 bg-muted/40 text-muted-foreground hover:bg-muted hover:text-foreground transition-all duration-150 disabled:opacity-25 disabled:cursor-not-allowed active:scale-[0.97] min-w-0"
                >
                  <span className="truncate">{nextItem?.title ?? "—"}</span>
                  <SkipForward className="h-3.5 w-3.5 shrink-0" />
                </button>
              </div>
            </div>
          );
        })()}

        {/* ── Zone 4: NEXT Preview ── */}
        {nextUp && nextUp.slide.sectionType !== "blank" && (() => {
          const nextUpSong = nextUp.songTitle ? nextSong : currentSong;
          const nextUpTheme = nextUpSong ? resolveTheme(nextUpSong) : effectiveTheme;
          const nextUpBg = nextUpSong ? resolveBg(nextUpSong) : effectiveBg;
          return (
            <div className="px-3 py-2.5 border-b border-border shrink-0">
              <div className="flex items-center gap-1.5 mb-1.5">
                <span className="text-[10px] font-black text-green-400 tracking-wider">NEXT</span>
                <span className="text-[10px] text-muted-foreground truncate">
                  {nextUp.songTitle ? `${nextUp.songTitle} — ${nextUp.slide.sectionLabel}` : nextUp.slide.sectionLabel}
                </span>
              </div>
              <div className="relative overflow-hidden rounded-lg border border-green-500/35 bg-black" style={{ aspectRatio: "16/9", containerType: "inline-size" }}>
                {nextUpBg && (
                  nextUpBg.startsWith("color:") ? (
                    <div className="absolute inset-0" style={{ background: nextUpBg.replace("color:", "") }} />
                  ) : (
                    <>
                      <img src={`${toFileUrl(nextUpBg)}`} className="absolute inset-0 w-full h-full object-cover" alt="" />
                      <div className="absolute inset-0" style={{ background: `rgba(0,0,0,${nextUpTheme.overlayOpacity / 100})` }} />
                    </>
                  )
                )}
                {nextUp.slide.sectionType === "verse" && nextUpSong?.itemType === "scripture" ? (() => {
                  const refPos = scriptureRefPosition ?? 'bottom-right'
                  const refEl = refPos !== 'hidden' ? (
                    <p className={`font-semibold relative z-10 shrink-0 truncate ${refPos === 'bottom-center' ? 'text-center' : refPos === 'top' ? 'text-left' : 'text-right'}`}
                      style={{ fontSize: "2.2cqw", color: "rgba(255,255,255,0.65)" }}>
                      {nextUp.slide.sectionLabel}
                    </p>
                  ) : null
                  return (
                    <div className="absolute inset-0 flex flex-col px-2 pt-1.5 pb-1">
                      {refPos === 'top' && refEl}
                      <div className="flex-1 flex items-center justify-center min-h-0">
                        <p className={`${scriptureTextAlign === 'left' ? 'text-left' : 'text-center'} font-bold leading-snug whitespace-pre-wrap relative z-10 w-full`}
                          style={{ fontSize: "4.5cqw", color: nextUpTheme.textColor, fontFamily: nextUpTheme.fontFamily }}>
                          {nextUp.slide.lines.join("\n")}
                        </p>
                      </div>
                      {refPos !== 'top' && refEl}
                    </div>
                  )
                })() : (
                  <div className="absolute inset-0 flex items-center justify-center px-2">
                    <p className="text-center font-bold leading-snug whitespace-pre-wrap relative z-10 w-full"
                      style={{ fontSize: "5cqw", color: nextUpTheme.textColor, fontFamily: nextUpTheme.fontFamily, textAlign: nextUpTheme.textAlign }}>
                      {nextUp.slide.lines.join("\n")}
                    </p>
                  </div>
                )}
              </div>
            </div>
          );
        })()}

        {/* ── Contextual Zone: scripture display controls ── */}
        {(currentSong?.itemType === "scripture" || currentSong?.itemType === "bible") && (
          <div className="px-3 py-3 border-b border-border shrink-0 flex flex-col gap-3">
            <h3 className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Scripture Display</h3>

            {/* Font size presets */}
            <div>
              <p className="text-[10px] text-muted-foreground mb-1.5">Font Size</p>
              <div className="flex rounded-lg overflow-hidden border border-border">
                {([32, 48, 64, 80] as const).map(size => (
                  <button
                    key={size}
                    onClick={() => {
                      setScriptureFontSize(size)
                      window.worshipsync.appState.set({ scriptureFontSize: size }).catch(() => {})
                    }}
                    className={`flex-1 py-1.5 text-[11px] font-semibold transition-colors ${
                      scriptureFontSize === size
                        ? "bg-primary text-primary-foreground"
                        : "bg-background text-muted-foreground hover:bg-accent/40"
                    }`}
                  >
                    {size}
                  </button>
                ))}
              </div>
            </div>

            {/* Align + Ref position */}
            <div className="flex gap-2">
              <div className="flex-1">
                <p className="text-[10px] text-muted-foreground mb-1.5">Align</p>
                <div className="flex rounded-lg overflow-hidden border border-border">
                  {(["left", "center"] as const).map(align => (
                    <button
                      key={align}
                      onClick={() => {
                        setScriptureTextAlign(align)
                        window.worshipsync.appState.set({ scriptureTextAlign: align }).catch(() => {})
                      }}
                      className={`flex-1 py-1.5 text-[11px] font-semibold capitalize transition-colors ${
                        scriptureTextAlign === align
                          ? "bg-primary text-primary-foreground"
                          : "bg-background text-muted-foreground hover:bg-accent/40"
                      }`}
                    >
                      {align === "left" ? "L" : "C"}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex-1">
                <p className="text-[10px] text-muted-foreground mb-1.5">Reference</p>
                <select
                  value={scriptureRefPosition}
                  onChange={e => {
                    const v = e.target.value as typeof scriptureRefPosition
                    setScriptureRefPosition(v)
                    window.worshipsync.appState.set({ scriptureRefPosition: v }).catch(() => {})
                  }}
                  className="w-full py-1.5 px-2 rounded-lg border border-border bg-background text-[11px] font-semibold text-foreground"
                >
                  <option value="top">Top</option>
                  <option value="bottom-right">B. Right</option>
                  <option value="bottom-center">B. Center</option>
                  <option value="hidden">Hidden</option>
                </select>
              </div>
            </div>
          </div>
        )}

        {/* ── Contextual Zone: countdown live readout ── */}
        {currentSong?.itemType === "countdown" && (
          <div className="px-3 py-4 border-b border-border shrink-0 flex flex-col items-center gap-3">
            <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground self-start">Countdown</p>
            <span className="text-4xl font-mono font-bold tracking-wider text-foreground tabular-nums">
              {countdownRunning ? countdownDisplay : computeCountdownDisplay()}
            </span>
            <button
              onClick={countdownRunning ? stopCountdown : startCountdown}
              className={`w-full flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-black uppercase tracking-wide transition-all duration-150 active:scale-[0.98] ${
                countdownRunning
                  ? "bg-red-600/15 border border-red-500/30 text-red-400 hover:bg-red-600/25"
                  : "bg-primary/15 border border-primary/30 text-primary hover:bg-primary/25"
              }`}
            >
              {countdownRunning ? <><Square className="h-3.5 w-3.5 fill-current" /> Hide</> : <><Play className="h-3.5 w-3.5 fill-current" /> Show</>}
            </button>
          </div>
        )}

        {/* ── Contextual Zone: section divider ── */}
        {currentSong?.itemType === "section" && (
          <div className="px-3 py-4 border-b border-border shrink-0 flex flex-col items-center gap-3 text-center">
            <Layers className="h-8 w-8 text-muted-foreground/25 mt-1" />
            <div>
              <p className="text-[12px] font-semibold text-foreground/60">Section Divider</p>
              <p className="text-[10px] text-muted-foreground/50 mt-0.5">Not projectable — select the item below it.</p>
            </div>
            {(() => {
              let nextIdx = selectedSongIdx + 1;
              while (nextIdx < liveSongs.length && liveSongs[nextIdx]?.itemType === "section") nextIdx++;
              const nextItem = nextIdx < liveSongs.length ? liveSongs[nextIdx] : null;
              return nextItem ? (
                <button
                  onClick={() => goNextSong()}
                  className="w-full flex items-center justify-center gap-2 py-2 rounded-lg text-[11px] font-semibold border border-border/70 bg-muted/40 text-muted-foreground hover:bg-muted hover:text-foreground transition-all duration-150 active:scale-[0.97]"
                >
                  <SkipForward className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{nextItem.title}</span>
                </button>
              ) : null;
            })()}
          </div>
        )}

        {/* ── Image controls — shown only for image media items (not audio/video) ── */}
        {currentSong?.itemType === "media" && !/\.(mp4|webm|mov|mp3|wav|ogg|m4a|aac|flac)$/i.test(currentSong.mediaPath ?? "") && (() => {
          const imgPath = currentSong.mediaPath;
          const isLive = !isBlank && !isLogo && activeSlideIdx === 0 && liveItemIdxRef.current === selectedSongIdx;
          const showImage = () => {
            if (!imgPath) return;
            window.worshipsync.slide.blank(false);
            window.worshipsync.slide.logo(false);
            window.worshipsync.slide.show({
              lines: [],
              songTitle: currentSong.title,
              sectionLabel: "",
              itemType: "media",
              slideIndex: 0,
              totalSlides: 1,
              lineupItemId: currentSong.lineupItemId,
              backgroundPath: imgPath,
              theme: {
                fontFamily: DEFAULT_THEME.fontFamily,
                fontSize: DEFAULT_THEME.fontSize,
                fontWeight: DEFAULT_THEME.fontWeight,
                textColor: DEFAULT_THEME.textColor,
                textAlign: DEFAULT_THEME.textAlign,
                textPosition: DEFAULT_THEME.textPosition,
                overlayOpacity: 0,
                textShadowOpacity: 0,
                maxLinesPerSlide: DEFAULT_THEME.maxLinesPerSlide,
                backgroundScaleMode: imgScaleMode,
              },
            });
            setIsBlank(false);
            setIsLogo(false);
            setActiveSlideIdx(0);
            liveItemIdxRef.current      = selectedSongIdx;
            liveSlideIdxRef.current     = 0;
            liveImgScaleModeRef.current = imgScaleMode;
          };
          const scaleModes: { value: typeof imgScaleMode; label: string }[] = [
            { value: "cover",   label: "Fill" },
            { value: "contain", label: "Fit" },
            { value: "stretch", label: "Stretch" },
          ];
          const handleScaleMode = (mode: typeof imgScaleMode) => {
            setImgScaleMode(mode);
            patchImageScaleMode(currentSong.lineupItemId, mode);
          };
          return (
            <div className="px-3 py-3 border-b border-border shrink-0 flex flex-col gap-2.5">
              {/* Scale mode toggle */}
              <div>
                <h3 className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1.5">Scale Mode</h3>
                <div className="flex rounded-lg overflow-hidden border border-border">
                  {scaleModes.map(m => (
                    <button
                      key={m.value}
                      onClick={() => handleScaleMode(m.value)}
                      className={`flex-1 py-1.5 text-[11px] font-semibold transition-colors ${
                        imgScaleMode === m.value
                          ? "bg-primary text-primary-foreground"
                          : "bg-background text-muted-foreground hover:bg-accent/40"
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Show on Screen */}
              <button
                onClick={showImage}
                disabled={!imgPath || (isLive && imgScaleMode === liveImgScaleModeRef.current)}
                className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-black uppercase tracking-wide transition-all duration-150 disabled:opacity-40 disabled:cursor-not-allowed active:scale-[0.98] bg-primary hover:bg-primary/90 text-primary-foreground shadow-[0_0_12px_rgba(139,92,246,0.2)]"
              >
                <Cast className="h-4 w-4" />
                {isLive && imgScaleMode !== liveImgScaleModeRef.current ? "Update Scale" : "Show on Screen"}
              </button>
            </div>
          );
        })()}

        {/* ── Media collection controls — Play Collection + auto-advance.
             Play Collection is hidden when the current item is a video (the
             video player's own Play button in the center panel already covers
             that, so it doesn't need a duplicate). Auto-advance always stays
             visible here — it's a collection-wide setting, not a per-item
             control, so it must be reachable even when every item happens to
             be a video. Playlist lives in the sidebar tree; reorder is in
             Builder. ── */}
        {currentSong?.itemType === "media_collection" && (() => {
          const cfg = parseMediaCollection(currentSong.mediaCollection);
          const items = cfg.items;
          const idx = Math.min(mediaCollectionIndex, Math.max(0, items.length - 1));
          const currentPath = items[idx];
          const isCurrentVideo = !!currentPath && /\.(mp4|webm|mov)$/i.test(currentPath);
          const patchCfg = (patch: Partial<MediaCollectionConfig>) => setMediaCollectionConfig(currentSong.lineupItemId, patch);

          return (
            <div className="px-3 py-3 border-b border-border shrink-0 flex flex-col gap-2.5">
              {/* Play Collection — re-pushes the current tile, e.g. after Blank.
                  Hidden for video since the center player already has Play. */}
              {!isCurrentVideo && (
                <button
                  onClick={() => showCollectionItemRef.current(idx)}
                  disabled={items.length === 0}
                  className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-black uppercase tracking-wide transition-all duration-150 disabled:opacity-40 disabled:cursor-not-allowed active:scale-[0.98] bg-primary hover:bg-primary/90 text-primary-foreground shadow-[0_0_12px_rgba(139,92,246,0.2)]"
                >
                  <Play className="h-4 w-4 fill-current" />
                  Play Collection
                </button>
              )}

              {/* Auto-advance */}
              <div className="flex flex-col gap-2">
                <label className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-foreground">Auto-advance</span>
                  <button
                    onClick={() => patchCfg({ autoAdvance: !cfg.autoAdvance })}
                    role="switch"
                    aria-checked={cfg.autoAdvance}
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors focus:outline-none ${
                      cfg.autoAdvance ? "bg-primary border-primary" : "bg-muted border-border"
                    }`}
                  >
                    <span className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${cfg.autoAdvance ? "translate-x-4" : "translate-x-0.5"}`} />
                  </button>
                </label>
                {cfg.autoAdvance && (
                  <>
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-muted-foreground">Seconds per image</span>
                      <input
                        type="number"
                        min={1}
                        max={300}
                        value={cfg.intervalSeconds}
                        onChange={e => {
                          const n = parseInt(e.target.value);
                          if (n >= 1) patchCfg({ intervalSeconds: n });
                        }}
                        className="w-14 h-6 px-1.5 text-[11px] text-center bg-background border border-border rounded focus:outline-none focus:ring-1 focus:ring-primary [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                      />
                    </div>
                    <p className="text-[10px] text-muted-foreground/40 leading-relaxed -mt-1">
                      Videos advance when they finish playing, not on this timer.
                    </p>
                    <label className="flex items-center justify-between">
                      <span className="text-[11px] font-medium text-foreground">Loop back to start</span>
                      <button
                        onClick={() => patchCfg({ loop: !cfg.loop })}
                        role="switch"
                        aria-checked={cfg.loop}
                        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors focus:outline-none ${
                          cfg.loop ? "bg-primary border-primary" : "bg-muted border-border"
                        }`}
                      >
                        <span className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${cfg.loop ? "translate-x-4" : "translate-x-0.5"}`} />
                      </button>
                    </label>
                  </>
                )}
              </div>
            </div>
          );
        })()}

        {/* Active Background — only for text-based projectable items */}
        {(currentSong?.itemType === "song" || currentSong?.itemType === "scripture" || currentSong?.itemType === "announcement" || currentSong?.itemType === "custom_text" || !currentSong) && <div className="px-3 py-3 border-b border-border shrink-0">
          <h3 className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-2">Active Background</h3>
          <div
            className="flex items-center gap-2.5 p-2 rounded-md bg-background/40 border border-border cursor-pointer hover:bg-accent/30 transition-colors"
            onClick={() => setShowBgPicker(v => !v)}
          >
            <div className="w-14 h-8 rounded overflow-hidden shrink-0 border border-border bg-black flex items-center justify-center">
              {effectiveBg ? (
                effectiveBg.startsWith("color:") ? (
                  <div className="w-full h-full" style={{ background: effectiveBg.replace("color:", "") }} />
                ) : (
                  <img src={`${toFileUrl(effectiveBg)}`} className="w-full h-full object-cover" alt="" />
                )
              ) : (
                <ImageIcon className="h-4 w-4 text-muted-foreground/40" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              {effectiveBg ? (
                <>
                  <p className="text-[11px] font-medium truncate">{basenameOf(effectiveBg) || "Background"}</p>
                  <p className={`text-[10px] ${/\.(mp4|webm|mov)$/i.test(effectiveBg) ? "text-green-400" : "text-muted-foreground"}`}>
                    {/\.(mp4|webm|mov)$/i.test(effectiveBg) ? "Playing • Looped" : "Static"}
                  </p>
                </>
              ) : (
                <>
                  <p className="text-[11px] font-medium text-muted-foreground">No background</p>
                  <p className="text-[10px] text-muted-foreground/60">Click to set one</p>
                </>
              )}
            </div>
          </div>
        </div>}

        {/* Cue Notes */}
        {currentSong?.notes && (
          <div className="px-3 py-3 border-b border-border shrink-0 bg-amber-500/5">
            <div className="flex items-center gap-1.5 mb-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-400 shrink-0" />
              <h3 className="text-[10px] font-black uppercase tracking-wider text-amber-400/80">Cue Notes</h3>
            </div>
            <p className="text-[11px] text-amber-300/80 leading-relaxed whitespace-pre-wrap break-words">
              {currentSong.notes}
            </p>
          </div>
        )}

        <div className="flex-1" />

        {/* Next Slide button — only for slide-based items */}
        {(currentSong?.itemType === "song" || currentSong?.itemType === "scripture" || currentSong?.itemType === "custom_text") && (
          <div className="p-3 shrink-0">
            <button
              onClick={goNextSlide}
              className="w-full py-3 bg-foreground text-background rounded-lg text-sm font-bold hover:opacity-90 transition-opacity flex items-center justify-center gap-2"
            >
              Next Slide <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>

      </div>{/* end inner row */}

      {/* ═════ BOTTOM OUTPUT BAR ═════ */}
      {outputBarCollapsed ? (

        /* ── Collapsed: 32px status strip ── */
        <div className="shrink-0 border-t border-border bg-card flex items-center px-4 gap-3" style={{ height: 32 }}>
          <div className="flex items-center gap-1.5 flex-1 min-w-0">
            <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${!isBlank && !isLogo && activeSlideIdx >= 0 ? "bg-green-500" : "bg-muted-foreground/30"}`} />
            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground shrink-0">Main</span>
            <span className="text-[10px] text-muted-foreground/60 truncate">
              — {displays.find(d => d.id === selectedDisplayId)?.label ?? "—"}
            </span>
          </div>
          <div className="h-4 w-px bg-border shrink-0" />
          <div className="flex items-center gap-1.5 flex-1 min-w-0">
            <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${confidenceOpen ? "bg-amber-400" : "bg-muted-foreground/30"}`} />
            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground shrink-0">Confidence</span>
            <span className={`text-[10px] font-semibold shrink-0 ${confidenceOpen ? "text-amber-400" : "text-muted-foreground/50"}`}>
              {confidenceOpen ? "ON" : "OFF"}
            </span>
            {confidenceOpen && (
              <span className="text-[10px] text-muted-foreground/60 truncate">
                — {displays.find(d => d.id === selectedConfidenceDisplayId)?.label ?? "—"}
              </span>
            )}
          </div>
          <button
            onClick={() => {
              const action = displayState.stagePresentationActive
                ? window.worshipsync.display.restoreDisplays
                : window.worshipsync.display.activateStagePresentation;
              action().then(setDisplayState);
            }}
            title="Stage Presentation Mode — one click to black out Main Projection while Confidence Monitor mirrors the full live content"
            className={`shrink-0 flex items-center gap-1 h-6 px-2 rounded-full text-[9px] font-black uppercase tracking-wider transition-colors border ${
              displayState.stagePresentationActive
                ? "bg-violet-500/20 text-violet-300 border-violet-500/40"
                : "bg-muted text-muted-foreground hover:bg-accent/60 border-transparent"
            }`}
          >
            <MonitorOff className="h-2.5 w-2.5" />
            Stage Presentation
          </button>
          <button
            onClick={() => setOutputBarCollapsed(false)}
            className="ml-auto shrink-0 flex items-center gap-1.5 h-6 px-2 rounded text-muted-foreground hover:text-foreground hover:bg-accent/50 transition-colors"
            title="Expand output bar"
          >
            <Tv className="h-3 w-3" />
            <span className="text-[9px] font-black uppercase tracking-widest">Outputs</span>
            <ChevronUp className="h-3 w-3" />
          </button>
        </div>

      ) : (

        /* ── Expanded outputs bar ── */
        <div className="shrink-0 border-t border-border bg-card flex flex-col" style={{ height: 200 }}>

          {/* Header strip */}
          <div className="flex items-center justify-between px-3 shrink-0" style={{ height: 22 }}>
            <div className="flex items-center gap-1.5">
              <Tv className="h-2.5 w-2.5 text-muted-foreground/40" />
              <span className="text-[7px] font-black uppercase tracking-[0.2em] text-muted-foreground/40">Outputs</span>
            </div>
            <div className="flex items-center gap-1.5">
              {displayState.autoRouting && (
                <span
                  className="flex items-center gap-1 text-[8px] font-bold uppercase tracking-wider text-amber-400 bg-amber-500/10 border border-amber-500/25 px-1.5 py-0.5 rounded-full"
                  title="This item's Display Routing preset is active — restores automatically when it stops being live"
                >
                  <Sparkles className="h-2 w-2" />
                  Auto: {displayState.autoRouting.preset === "stage_only" ? "Stage Only" : "Both Screens"}
                </span>
              )}
              <button
                onClick={() => {
                  const action = displayState.stagePresentationActive
                    ? window.worshipsync.display.restoreDisplays
                    : window.worshipsync.display.activateStagePresentation;
                  action().then(setDisplayState);
                }}
                title="One click: blacks out Main Projection while Confidence Monitor mirrors the full live content — for children's dance and other performances"
                className={`flex items-center gap-1 h-5 px-2 rounded-full text-[9px] font-black uppercase tracking-wider transition-colors border ${
                  displayState.stagePresentationActive
                    ? "bg-violet-500/20 text-violet-300 border-violet-500/40"
                    : "bg-muted text-muted-foreground hover:bg-accent/60 border-transparent"
                }`}
              >
                <MonitorOff className="h-2.5 w-2.5" />
                Stage Presentation
              </button>
              {displayState.canRestore && (
                <button
                  onClick={() => window.worshipsync.display.restoreDisplays().then(setDisplayState)}
                  title="Restore the display setup from before Stage Presentation Mode"
                  className="flex items-center gap-1 h-5 px-2 rounded-full text-[9px] font-bold uppercase tracking-wider bg-muted text-muted-foreground hover:bg-accent/60 transition-colors"
                >
                  <RefreshCw className="h-2.5 w-2.5" /> Restore
                </button>
              )}
            </div>
            <button
              onClick={() => setOutputBarCollapsed(true)}
              title="Collapse output bar"
              className="flex items-center h-4 px-1 rounded text-muted-foreground/50 hover:text-foreground hover:bg-accent/50 transition-colors"
            >
              <ChevronDown className="h-3 w-3" />
            </button>
          </div>

          {/* Column area — flex row of 3 columns */}
          <div className="flex flex-1 min-h-0 border-t border-border">

          {/* ─ Main Projection (~48%) ─ */}
          <div className="flex flex-col px-3 pt-2 pb-2 min-w-0" style={{ flex: '0 0 48%' }}>
            {/* Column header */}
            <div className="flex items-center gap-1.5 mb-1 shrink-0">
              <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${!isBlank && !isLogo && (countdownRunning || liveSlideIdxRef.current >= 0) ? "bg-green-500" : "bg-muted-foreground/30"}`} />
              <span className="text-[9px] font-black uppercase tracking-wider text-muted-foreground">Main Projection</span>
              <div className="ml-auto flex items-center gap-1.5">
                {selectedDisplayId !== undefined && !displays.find(d => d.id === selectedDisplayId) && (
                  <span className="flex items-center gap-1 text-[8px] font-bold text-red-400 bg-red-500/10 border border-red-500/25 px-1 py-0.5 rounded-full leading-none">
                    <AlertCircle className="h-2 w-2 shrink-0" /> Disconnected
                  </span>
                )}
                <button
                  onClick={() => window.worshipsync.display.setMainBlackout(!displayState.mainBlackout).then(setDisplayState)}
                  title="Blacks out Main Projection only — the live content underneath keeps running and the Confidence Monitor is unaffected"
                  className={`shrink-0 text-[9px] font-bold px-1.5 py-0.5 rounded-full transition-colors ${
                    displayState.mainBlackout
                      ? "bg-violet-500/20 text-violet-300 hover:bg-red-500/15 hover:text-red-400"
                      : "bg-muted text-muted-foreground hover:bg-primary/20 hover:text-primary"
                  }`}
                >
                  {displayState.mainBlackout ? "BLACKED OUT" : "Blackout"}
                </button>
              </div>
            </div>
            {/* Thumbnail — 16:9, height-driven */}
            <div className="flex-1 flex items-center min-h-0 mb-1">
              <div className="h-full aspect-video max-w-full relative rounded overflow-hidden border border-border bg-black">
                {/* Background layer */}
                {!isBlank && !isLogo && (liveSlide?.sectionType !== "blank" || liveBibleVerse || liveMediaCollectionBg) && (() => {
                  const outputBg = liveBibleVerse ? (liveBibleVerse.bg ?? liveBg) : liveMediaCollectionBg ?? liveBg;
                  if (!outputBg) return null;
                  return outputBg.startsWith("color:") ? (
                    <div className="absolute inset-0" style={{ background: outputBg.replace("color:", "") }} />
                  ) : /\.(mp4|webm|mov)$/i.test(outputBg) ? (
                    <video src={`${toFileUrl(outputBg)}`} className="absolute inset-0 w-full h-full object-cover" muted preload="none" />
                  ) : (
                    <>
                      <img src={`${toFileUrl(outputBg)}`} className="absolute inset-0 w-full h-full object-cover" alt="" />
                      <div className="absolute inset-0" style={{ background: `rgba(0,0,0,${liveTheme.overlayOpacity / 100})` }} />
                    </>
                  );
                })()}
                {/* Content / state overlay */}
                {displayState.mainBlackout ? (
                  <div className="absolute inset-0 bg-black flex flex-col items-center justify-center gap-1 z-10">
                    <MonitorOff className="h-4 w-4 text-violet-400/50" />
                    <span className="text-[8px] font-bold uppercase tracking-widest text-violet-400/50">Blacked Out</span>
                  </div>
                ) : isLogo ? (
                  <div className="absolute inset-0 bg-gradient-to-br from-zinc-900 to-black flex flex-col items-center justify-center gap-1">
                    <Tv className="h-4 w-4 text-muted-foreground/40" />
                    <span className="text-[8px] font-bold uppercase tracking-widest text-muted-foreground/40">Logo</span>
                  </div>
                ) : isBlank ? (
                  <div className="absolute inset-0 bg-black flex flex-col items-center justify-center gap-1">
                    <MonitorOff className="h-4 w-4 text-muted-foreground/25" />
                    <span className="text-[8px] font-bold uppercase tracking-widest text-muted-foreground/25">Blank</span>
                  </div>
                ) : countdownRunning ? (
                  <div className="absolute inset-0 flex flex-col items-center justify-center" style={{ background: "linear-gradient(to bottom, rgba(0,0,0,0.52) 0%, rgba(0,0,0,0.62) 100%), linear-gradient(135deg, #1a1a2e 0%, #16213e 60%, #0f3460 100%)" }}>
                    <div style={{ fontSize: 7, fontWeight: 800, letterSpacing: "0.3em", textTransform: "uppercase", color: "#fff", marginBottom: 2 }}>Welcome</div>
                    <div style={{ fontSize: 5, color: "rgba(255,255,255,0.7)", marginBottom: 5 }}>Our Sunday Service will begin in</div>
                    {(() => {
                      const hasDays = countdownDisplay.includes("d");
                      const timePart = hasDays ? (countdownDisplay.split(" ")[1] ?? "00:00:00") : countdownDisplay;
                      const dayVal = hasDays ? (countdownDisplay.split(" ")[0] ?? "").replace("d", "") : null;
                      const segs = timePart.split(":");
                      const showHours = hasDays || Number(segs[0]) > 0;
                      const segments: { v: string; lbl: string }[] = [];
                      if (dayVal && Number(dayVal) > 0) segments.push({ v: dayVal, lbl: "Days" });
                      if (showHours) segments.push({ v: segs[0] ?? "00", lbl: "Hrs" });
                      segments.push({ v: segs[segs.length - 2] ?? "00", lbl: "Min" });
                      segments.push({ v: segs[segs.length - 1] ?? "00", lbl: "Sec" });
                      return (
                        <div style={{ display: "flex", alignItems: "flex-end", gap: 0 }}>
                          {segments.map((seg, i) => (
                            <div key={seg.lbl} style={{ display: "flex", alignItems: "flex-end" }}>
                              {i > 0 && <span style={{ fontSize: 14, fontWeight: 800, color: "rgba(255,255,255,0.4)", lineHeight: 1, paddingBottom: 6, margin: "0 1px" }}>:</span>}
                              <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
                                <span style={{ fontSize: 20, fontWeight: 800, color: "#fff", lineHeight: 1, fontVariantNumeric: "tabular-nums", letterSpacing: "0.03em" }}>{seg.v}</span>
                                <span style={{ fontSize: 4, fontWeight: 600, color: "rgba(255,255,255,0.5)", letterSpacing: "0.2em", textTransform: "uppercase", marginTop: 2 }}>{seg.lbl}</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      );
                    })()}
                    <div style={{ fontSize: 5, color: "rgba(255,255,255,0.55)", marginTop: 5, textAlign: "center" }}>Please find your seats</div>
                  </div>
                ) : !liveBibleVerse && liveSlide && liveSlide.sectionType !== "blank" ? (
                  liveSong?.itemType === "scripture" ? (() => {
                    const refPos = scriptureRefPosition ?? 'bottom-right'
                    const refEl = refPos !== 'hidden' ? (
                      <p className={`text-[7px] font-semibold shrink-0 truncate px-2 pb-1.5 ${refPos === 'bottom-center' ? 'text-center' : refPos === 'top' ? 'text-left' : 'text-right'}`}
                        style={{ color: "rgba(255,255,255,0.55)" }}>
                        {liveSlide.sectionLabel}
                      </p>
                    ) : null
                    return (
                      <div className="absolute inset-0 flex flex-col">
                        {refPos === 'top' && refEl}
                        <div className="flex-1 flex items-center justify-center p-2 min-h-0">
                          <p className={`text-[9px] font-medium leading-snug line-clamp-4 whitespace-pre-wrap w-full ${scriptureTextAlign === 'left' ? 'text-left' : 'text-center'}`}
                            style={{ color: liveTheme.textColor }}>
                            {liveSlide.lines.join("\n")}
                          </p>
                        </div>
                        {refPos !== 'top' && refEl}
                      </div>
                    )
                  })() : (
                  <div className="absolute inset-0 flex items-center justify-center p-2">
                    <p className="text-[9px] text-white/90 font-medium text-center leading-snug line-clamp-4 whitespace-pre-wrap" style={{ color: liveTheme.textColor }}>
                      {liveSlide.lines.join("\n")}
                    </p>
                  </div>
                  )
                ) : liveBibleVerse ? (() => {
                    const refPos = scriptureRefPosition ?? 'bottom-right'
                    const refEl = refPos !== 'hidden' ? (
                      <p className={`text-[7px] font-semibold shrink-0 truncate px-2 pb-1.5 ${refPos === 'bottom-center' ? 'text-center' : refPos === 'top' ? 'text-left' : 'text-right'}`}
                        style={{ color: "rgba(255,255,255,0.55)" }}>
                        {liveBibleVerse.sectionLabel}
                      </p>
                    ) : null
                    return (
                      <div className="absolute inset-0 flex flex-col">
                        {refPos === 'top' && refEl}
                        <div className="flex-1 flex items-center justify-center p-2 min-h-0">
                          <p className={`text-[9px] font-medium leading-snug line-clamp-4 whitespace-pre-wrap w-full ${scriptureTextAlign === 'left' ? 'text-left' : 'text-center'}`}
                            style={{ color: "#ffffff" }}>
                            {liveBibleVerse.text}
                          </p>
                        </div>
                        {refPos !== 'top' && refEl}
                      </div>
                    )
                  })() : (
                  <div className="absolute inset-0 bg-zinc-950 flex flex-col items-center justify-center gap-1">
                    <MonitorOff className="h-3.5 w-3.5 text-muted-foreground/20" />
                    <span className="text-[8px] font-medium text-muted-foreground/25">Nothing live</span>
                    <span className="text-[7px] text-muted-foreground/18">Click a slide to begin</span>
                  </div>
                )}
              </div>
            </div>
            {/* Controls row */}
            <div className="shrink-0">
              <select
                className={`w-full bg-input text-[10px] text-foreground border rounded px-1.5 py-1 outline-none cursor-pointer ${
                  selectedDisplayId !== undefined && !displays.find(d => d.id === selectedDisplayId)
                    ? "border-red-500/50"
                    : "border-border"
                }`}
                value={selectedDisplayId ?? ""}
                onChange={(e) => {
                  const id = Number(e.target.value);
                  const prev = { prevMain: selectedDisplayId, prevConf: selectedConfidenceDisplayId };
                  setSelectedDisplayId(id);
                  window.worshipsync.appState.set({ outputDisplayId: id }).catch(() => {});
                  if (projectionOpen) window.worshipsync.window.moveProjection(id);
                  if (routingUndoTimerRef.current) clearTimeout(routingUndoTimerRef.current);
                  setRoutingUndoState(prev);
                  routingUndoTimerRef.current = setTimeout(() => setRoutingUndoState(null), 5000);
                }}
              >
                {selectedDisplayId !== undefined && !displays.find(d => d.id === selectedDisplayId) && (
                  <option value={selectedDisplayId} disabled>Saved display (not connected)</option>
                )}
                {displays.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}{d.isPrimary ? " (Primary)" : ""} — {d.width}×{d.height}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Column divider */}
          <div className="w-px bg-border my-2 shrink-0" />

          {/* ─ Confidence Monitor (~32%) ─ */}
          <div className="flex flex-col px-3 pt-2 pb-2 min-w-0" style={{ flex: '0 0 32%' }}>
            {/* Column header */}
            <div className="flex items-center gap-1.5 mb-1 shrink-0">
              <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${confidenceOpen ? "bg-amber-400" : "bg-muted-foreground/30"}`} />
              <span className="text-[9px] font-black uppercase tracking-wider text-muted-foreground">Confidence</span>
              {confidenceOpen && selectedConfidenceDisplayId !== undefined && !displays.find(d => d.id === selectedConfidenceDisplayId) && (
                <span className="flex items-center gap-1 text-[8px] font-bold text-red-400 bg-red-500/10 border border-red-500/25 px-1 py-0.5 rounded-full leading-none">
                  <AlertCircle className="h-2 w-2 shrink-0" /> Disc.
                </span>
              )}
              <button
                onClick={() => {
                  const next = !confidenceOpen;
                  if (confidenceOpen) { window.worshipsync.confidence.close(); setConfidenceOpen(false); }
                  else { window.worshipsync.confidence.open(selectedConfidenceDisplayId); setConfidenceOpen(true); }
                  if (confidenceSaveTimerRef.current) clearTimeout(confidenceSaveTimerRef.current);
                  setConfidenceSaveToast(next);
                  confidenceSaveTimerRef.current = setTimeout(() => setConfidenceSaveToast(null), 5000);
                }}
                className={`ml-auto text-[9px] font-bold px-1.5 py-0.5 rounded-full transition-colors ${
                  confidenceOpen
                    ? "bg-amber-500/20 text-amber-400 hover:bg-red-500/15 hover:text-red-400"
                    : "bg-muted text-muted-foreground hover:bg-primary/20 hover:text-primary"
                }`}
              >
                {confidenceOpen ? "ON" : "OFF"}
              </button>
            </div>
            {/* Mode selector — Confidence (text-only, default) / Mirror (full projection
                content incl. backgrounds/video) / Blackout (solid black, window stays open) */}
            {confidenceOpen && (
              <div className="flex rounded-lg overflow-hidden border border-border mb-1.5 shrink-0">
                {([
                  { value: "confidence" as const, label: "Text" },
                  { value: "mirror" as const, label: "Mirror" },
                  { value: "blackout" as const, label: "Black" },
                ]).map(m => (
                  <button
                    key={m.value}
                    title={
                      m.value === "confidence" ? "Text-only confidence layout (default)" :
                      m.value === "mirror" ? "Mirrors the full Main Projection, including backgrounds and video" :
                      "Solid black — window stays open"
                    }
                    onClick={() => window.worshipsync.display.setConfidenceMode(m.value).then(setDisplayState)}
                    className={`flex-1 py-1 text-[9px] font-bold uppercase tracking-wide transition-colors ${
                      displayState.confidenceMode === m.value
                        ? "bg-amber-500/80 text-black"
                        : "bg-background text-muted-foreground hover:bg-accent/40"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            )}
            {/* Thumbnail — 16:9, height-driven */}
            <div className="flex-1 flex items-center min-h-0 mb-1">
              <div
                className="h-full aspect-video max-w-full relative rounded overflow-hidden border"
                style={{
                  background: "#080810",
                  borderColor: confidenceOpen ? "rgba(139,92,246,0.35)" : "rgba(255,255,255,0.08)",
                }}
              >
              {!confidenceOpen ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-1">
                  <MonitorOff className="h-3.5 w-3.5" style={{ color: "rgba(255,255,255,0.15)" }} />
                  <span className="text-[8px] font-medium" style={{ color: "rgba(255,255,255,0.15)" }}>Off</span>
                </div>
              ) : displayState.confidenceMode === "blackout" ? (
                <div className="absolute inset-0 bg-black flex flex-col items-center justify-center gap-1">
                  <MonitorOff className="h-3.5 w-3.5" style={{ color: "rgba(255,255,255,0.15)" }} />
                  <span className="text-[7px] font-bold uppercase tracking-widest" style={{ color: "rgba(255,255,255,0.15)" }}>Blackout</span>
                </div>
              ) : displayState.confidenceMode === "mirror" ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-1" style={{ background: "rgba(139,92,246,0.08)" }}>
                  <Sparkles className="h-3.5 w-3.5 text-violet-400/60" />
                  <span className="text-[7px] font-bold uppercase tracking-widest text-violet-400/60">Mirroring Main</span>
                </div>
              ) : isBlank ? (
                liveEnlargedNext ? liveEnlargedNext : (
                  <div className="absolute inset-0 flex items-center justify-center" style={{ background: "#000" }}>
                    <span className="text-[7px] font-bold uppercase tracking-widest" style={{ color: "rgba(255,255,255,0.12)" }}>Screen Blank</span>
                  </div>
                )
              ) : countdownRunning ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-1">
                  <span className="font-bold tabular-nums" style={{ fontSize: 22, letterSpacing: "-0.03em", fontFamily: "'SF Mono','Fira Code',monospace", color: "#ffffff" }}>
                    {countdownDisplay}
                  </span>
                  <span className="text-[6px] font-semibold uppercase tracking-widest" style={{ color: "rgba(255,255,255,0.3)" }}>Until Service Starts</span>
                </div>
              ) : !liveBibleVerse && liveSlide && liveSlide.sectionType !== "blank" && liveSong?.itemType === "announcement" && liveSlide.cards?.filter(c => c.heading).length ? (
                <div className="absolute inset-0 flex flex-col justify-center gap-1 px-2 py-1.5 overflow-hidden">
                  <span className="text-[7px] font-black uppercase tracking-widest text-center" style={{ color: "#fbbf24", opacity: 0.8 }}>
                    {liveSong.title}
                  </span>
                  {liveSlide.cards.filter(c => c.heading).slice(0, 3).map(card => (
                    <div key={card.id} className="flex items-center gap-1 min-w-0">
                      {(card.day || card.time) && (
                        <span className="shrink-0 rounded px-1 text-[5px] font-black leading-tight text-center" style={{ background: liveTheme.accentColor ?? '#fbbf24', color: '#000', minWidth: 18 }}>
                          {card.day && <span style={{ display: 'block' }}>{card.day}</span>}
                          {card.time && <span style={{ display: 'block' }}>{card.time}</span>}
                        </span>
                      )}
                      <span className="text-[7px] font-semibold leading-tight truncate" style={{ color: '#fff' }}>{card.heading}</span>
                    </div>
                  ))}
                  {liveSlide.cards.filter(c => c.heading).length > 3 && (
                    <span className="text-[6px] text-center" style={{ color: 'rgba(255,255,255,0.3)' }}>+{liveSlide.cards.filter(c => c.heading).length - 3} more</span>
                  )}
                </div>
              ) : !liveBibleVerse && liveSlide && liveSlide.sectionType !== "blank" && liveSlide.lines.filter(Boolean).length > 0 ? (
                liveSong?.itemType === "scripture" ? (() => {
                  const refPos = scriptureRefPosition ?? 'bottom-right'
                  const refEl = refPos !== 'hidden' ? (
                    <p className={`text-[7px] font-semibold shrink-0 truncate px-2 pb-1 ${refPos === 'bottom-center' ? 'text-center' : refPos === 'top' ? 'text-left' : 'text-right'}`}
                      style={{ color: "rgba(255,255,255,0.55)" }}>
                      {liveSlide.sectionLabel}
                    </p>
                  ) : null
                  return (
                    <div className="absolute inset-0 flex flex-col">
                      {refPos === 'top' && refEl}
                      <div className="flex-1 flex items-center justify-center px-2 pt-1.5 min-h-0 overflow-hidden">
                        <p className={`text-[8px] font-bold leading-snug line-clamp-4 whitespace-pre-wrap w-full ${scriptureTextAlign === 'left' ? 'text-left' : 'text-center'}`}
                          style={{ color: "#ffffff" }}>
                          {liveSlide.lines.filter(Boolean).join("\n")}
                        </p>
                      </div>
                      {refPos !== 'top' && refEl}
                    </div>
                  )
                })() : (
                <div className="absolute inset-0 flex flex-col">
                  <div className="flex-1 flex items-center justify-center px-2 pt-1.5 min-h-0 overflow-hidden">
                    <p className="text-[8px] font-bold leading-snug line-clamp-4 whitespace-pre-wrap w-full text-center" style={{ color: "#ffffff" }}>
                      {liveSlide.lines.filter(Boolean).join("\n")}
                    </p>
                  </div>
                  {/* Next panel — shown only for non-scripture items */}
                  {showLiveNextPanel && liveNextPanel}
                </div>
                )
              ) : liveBibleVerse ? (() => {
                  const refPos = scriptureRefPosition ?? 'bottom-right'
                  const refEl = refPos !== 'hidden' ? (
                    <p className={`text-[7px] font-semibold shrink-0 truncate px-2 pb-1 ${refPos === 'bottom-center' ? 'text-center' : refPos === 'top' ? 'text-left' : 'text-right'}`}
                      style={{ color: "rgba(255,255,255,0.55)" }}>
                      {liveBibleVerse.sectionLabel}
                    </p>
                  ) : null
                  return (
                    <div className="absolute inset-0 flex flex-col">
                      {refPos === 'top' && refEl}
                      <div className="flex-1 flex items-center justify-center px-2 pt-1.5 min-h-0 overflow-hidden">
                        <p className={`text-[8px] font-bold leading-snug line-clamp-4 whitespace-pre-wrap w-full ${scriptureTextAlign === 'left' ? 'text-left' : 'text-center'}`}
                          style={{ color: "#ffffff" }}>
                          {liveBibleVerse.text}
                        </p>
                      </div>
                      {refPos !== 'top' && refEl}
                    </div>
                  )
                })() : (
                <div className="absolute inset-0 flex items-center justify-center">
                  <span className="text-[7px]" style={{ color: "rgba(255,255,255,0.18)" }}>Waiting for slides…</span>
                </div>
              )}
              </div>
            </div>
            {/* Controls row */}
            <div className="shrink-0">
              <select
                className={`w-full bg-input text-[10px] text-foreground border rounded px-1.5 py-1 outline-none cursor-pointer ${
                  confidenceOpen && selectedConfidenceDisplayId !== undefined && !displays.find(d => d.id === selectedConfidenceDisplayId)
                    ? "border-red-500/50"
                    : "border-border"
                }`}
                value={selectedConfidenceDisplayId ?? ""}
                onChange={(e) => {
                  const id = Number(e.target.value) || undefined;
                  const prev = { prevMain: selectedDisplayId, prevConf: selectedConfidenceDisplayId };
                  setSelectedConfidenceDisplayId(id);
                  if (id !== undefined) window.worshipsync.appState.set({ confidenceDisplayId: id }).catch(() => {});
                  if (confidenceOpen && id !== undefined) window.worshipsync.confidence.move(id);
                  if (routingUndoTimerRef.current) clearTimeout(routingUndoTimerRef.current);
                  setRoutingUndoState(prev);
                  routingUndoTimerRef.current = setTimeout(() => setRoutingUndoState(null), 5000);
                }}
              >
                {selectedConfidenceDisplayId !== undefined && !displays.find(d => d.id === selectedConfidenceDisplayId) && (
                  <option value={selectedConfidenceDisplayId} disabled>Saved display (not connected)</option>
                )}
                {displays.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}{d.isPrimary ? " (Primary)" : ""} — {d.width}×{d.height}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Column divider */}
          <div className="w-px bg-border my-2 shrink-0" />

          {/* ─ Stage Display (~20%) ─ */}
          <div className="flex flex-col px-3 pt-2 pb-2 flex-1 min-w-0">
            {/* Column header */}
            <div className="flex items-center gap-1.5 mb-1 shrink-0">
              <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${stageRunning ? "bg-green-500" : "bg-muted-foreground/30"}`} />
              <span className="text-[9px] font-black uppercase tracking-wider text-muted-foreground">Stage Display</span>
            </div>
            {/* Content */}
            <div className="flex-1 flex flex-col justify-center gap-2 min-h-0">
              <div className="flex items-center gap-2">
                <span className="text-[9px] text-muted-foreground/60 uppercase tracking-wider">Port</span>
                <span className="text-[10px] font-mono font-bold text-foreground">{stagePort}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${stageClients > 0 ? "bg-green-500" : "bg-muted-foreground/25"}`} />
                <span className="text-[9px] text-muted-foreground">{stageClients} connected</span>
              </div>
              <button
                onClick={() => {
                  if (stageRunning) {
                    window.worshipsync.stageDisplay.stop().then(() => { setStageRunning(false); setStageClients(0); }).catch(() => {})
                  } else {
                    window.worshipsync.stageDisplay.start(stagePort).then(() => setStageRunning(true)).catch(() => {})
                  }
                }}
                className={`text-[9px] font-bold px-3 py-1 rounded transition-colors w-full ${
                  stageRunning
                    ? "bg-red-500/10 text-red-400 hover:bg-red-500/20 border border-red-500/25"
                    : "bg-primary/10 text-primary hover:bg-primary/20 border border-primary/25"
                }`}
              >
                {stageRunning ? "Stop" : "Start"}
              </button>
            </div>
          </div>

          </div>{/* end column area */}
        </div>
      )}

      </div>{/* end CENTER+RIGHT+OUTPUT column */}

      </div>{/* end BODY */}

      {/* Keyboard shortcuts overlay */}
      {showHelp && (
        <div
          className="absolute inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
          onClick={() => setShowHelp(false)}
        >
          <div
            className="bg-card border border-border rounded-xl shadow-2xl w-[420px] max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal header */}
            <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-border">
              <div className="flex items-center gap-2">
                <Keyboard className="h-4 w-4 text-muted-foreground" />
                <h3 className="text-sm font-semibold">Keyboard Shortcuts</h3>
              </div>
              <button
                onClick={() => setShowHelp(false)}
                className="h-6 w-6 rounded flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-accent/50 transition-colors"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Shortcut groups */}
            <div className="px-5 py-4 space-y-5 text-sm">
              {(
                [
                  {
                    group: "Navigation",
                    items: [
                      { keys: ["→", "Space"], label: "Next slide" },
                      { keys: ["←"], label: "Previous slide" },
                      { keys: ["Tab"], label: "Next item" },
                      { keys: ["⇧ Tab"], label: "Previous item" },
                    ],
                  },
                  {
                    group: "Output",
                    items: [
                      { keys: ["B"], label: "Toggle blank screen (black)" },
                      { keys: ["U"], label: "Unblank screen" },
                    ],
                  },
                  {
                    group: "Interface",
                    items: [
                      { keys: ["?"], label: "Toggle this help overlay" },
                      { keys: ["Esc"], label: "Close overlay" },
                    ],
                  },
                ] as { group: string; items: { keys: string[]; label: string }[] }[]
              ).map(({ group, items }) => (
                <div key={group}>
                  <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-2">
                    {group}
                  </p>
                  <div className="space-y-1.5">
                    {items.map(({ keys, label }) => (
                      <div key={label} className="flex items-center justify-between gap-4">
                        <span className="text-foreground/80">{label}</span>
                        <div className="flex items-center gap-1 shrink-0">
                          {keys.map((k, i) => (
                            <React.Fragment key={k}>
                              {i > 0 && (
                                <span className="text-[10px] text-muted-foreground">or</span>
                              )}
                              <kbd className="inline-flex items-center justify-center min-w-[28px] h-6 px-1.5 rounded border border-border bg-background text-[11px] font-mono font-medium shadow-sm">
                                {k}
                              </kbd>
                            </React.Fragment>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <p className="px-5 pb-4 text-[10px] text-muted-foreground">
              Press <kbd className="inline-flex items-center px-1 rounded border border-border bg-background font-mono text-[10px]">Esc</kbd> or click outside to dismiss.
            </p>
          </div>
        </div>
      )}

      {/* Library modal */}
      {showLibrary && (
        <LibraryModal
          onClose={() => { setShowLibrary(false); setInsertAfterSectionId(null); setCollectionAppendTarget(null); }}
          onAdd={handleLibraryAdd}
          onAddCountdown={async () => {
            const prevLen = useServiceStore.getState().lineup.length;
            await addCountdownToLineup();
            if (insertAfterSectionId !== null) await repositionAfterSection(insertAfterSectionId, prevLen);
          }}
          onAddBibleBrowser={async () => {
            const prevLen = useServiceStore.getState().lineup.length;
            await addBibleBrowserToLineup();
            if (insertAfterSectionId !== null) await repositionAfterSection(insertAfterSectionId, prevLen);
            setSelectedSongIdx(useServiceStore.getState().lineup.length - 1);
          }}
          onAddMusicPlayer={async () => {
            const prevLen = useServiceStore.getState().lineup.length;
            await addMusicPlayerToLineup();
            if (insertAfterSectionId !== null) await repositionAfterSection(insertAfterSectionId, prevLen);
            setSelectedSongIdx(useServiceStore.getState().lineup.length - 1);
          }}
          onAddMedia={collectionAppendTarget !== null ? (path) => {
            pendingCollectionAppendRef.current = [...pendingCollectionAppendRef.current, path];
            appendToMediaCollection(collectionAppendTarget, pendingCollectionAppendRef.current);
          } : handleAddMedia}
          onAddMediaCollection={collectionAppendTarget !== null ? (paths) => {
            pendingCollectionAppendRef.current = [...pendingCollectionAppendRef.current, ...paths];
            appendToMediaCollection(collectionAppendTarget, pendingCollectionAppendRef.current);
          } : undefined}
          initialTab={collectionAppendTarget !== null ? "media" : undefined}
          onAddAnnouncement={async (title, content) => {
            const prevLen = useServiceStore.getState().lineup.length;
            await addAnnouncementToLineup({ title, content });
            if (insertAfterSectionId !== null) await repositionAfterSection(insertAfterSectionId, prevLen);
          }}
          onAddCustomText={async (title) => {
            const prevLen = useServiceStore.getState().lineup.length;
            await addCustomTextToLineup({ title, slides: [newCustomTextSlide()] });
            if (insertAfterSectionId !== null) await repositionAfterSection(insertAfterSectionId, prevLen);
          }}
          excludeIds={liveSongs
            .filter((s) => s.itemType === "song")
            .map((s) => s.songId)}
          availableTranslations={availableTranslations}
          defaultTranslation={scriptureTranslation}
          recentScriptures={recentScriptures}
          onAddScriptureByRef={handleScriptureByRef}
          onTranslationChange={id => {
            setScriptureTranslation(id)
            window.worshipsync.appState.set({ lastBibleTranslation: id }).catch(() => {})
          }}
        />
      )}

      {showBgPicker && liveSongs[selectedSongIdx] && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={() => { setShowBgPicker(false); setPendingBgSave(null); }}>
          <div className="bg-card border border-border rounded-xl shadow-2xl w-[420px] max-h-[80vh] flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between p-4 border-b border-border shrink-0">
              <span className="text-sm font-semibold">Background</span>
              <button onClick={() => { setShowBgPicker(false); setPendingBgSave(null); }} className="text-muted-foreground hover:text-foreground transition-colors">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="overflow-y-auto p-4">
              <BackgroundPickerPanel
                currentBackground={liveSongs[selectedSongIdx].backgroundPath}
                previewLabel={liveSongs[selectedSongIdx].title}
                onSelect={handleBackgroundSelect}
              />
            </div>
            {pendingBgSave && (
              <div className="shrink-0 border-t border-border bg-muted/40 px-4 py-3 flex items-center gap-3">
                <p className="text-xs text-muted-foreground flex-1">
                  Applied for this session only.
                </p>
                <button
                  onClick={() => { setPendingBgSave(null); setShowBgPicker(false); }}
                  className="text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
                >
                  Keep session only
                </button>
                <Button size="sm" className="h-7 text-xs gap-1.5" onClick={handleSaveBg} disabled={savingBg}>
                  {savingBg ? "Saving…" : "Save to song"}
                </Button>
              </div>
            )}
          </div>
        </div>
      )}

      {showEditLyrics && liveSongs[selectedSongIdx] && (
        <EditLyricsModal
          songTitle={liveSongs[selectedSongIdx].title}
          artist={liveSongs[selectedSongIdx].artist}
          initialLyrics={editLyricsInitial}
          onClose={() => setShowEditLyrics(false)}
          onSave={handleSaveLyrics}
        />
      )}

    </div>
  );
}

// ── Service Switcher Row ─────────────────────────────────────────────────────

function SwitcherRow({
  svc,
  isCurrent,
  isPending,
  onSelect,
}: {
  svc: ServiceDate;
  isCurrent: boolean;
  isPending: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      onClick={onSelect}
      disabled={isCurrent}
      className={`w-full text-left px-3 py-2 flex items-center gap-2 transition-colors
        ${isCurrent ? "bg-accent/40 cursor-default" : "hover:bg-accent"}
        ${isPending ? "bg-amber-500/10" : ""}`}
    >
      <Calendar className={`h-3.5 w-3.5 shrink-0 ${isPending ? "text-amber-500" : "text-muted-foreground"}`} />
      <div className="min-w-0 flex-1">
        <p className={`text-xs font-medium truncate ${isPending ? "text-amber-500" : ""}`}>{svc.label}</p>
        <p className="text-[10px] text-muted-foreground">
          {new Date(svc.date + "T00:00:00").toLocaleDateString("en-US", {
            month: "short",
            day: "numeric",
            year: "numeric",
          })}
        </p>
      </div>
      {isCurrent && (
        <span className="text-[10px] font-semibold text-primary shrink-0">Active</span>
      )}
      {isPending && (
        <span className="text-[10px] font-semibold text-amber-500 shrink-0">Tap confirm</span>
      )}
    </button>
  );
}

// ── Pre-Live Idle State ──────────────────────────────────────────────────────

function PreLiveIdle({
  serviceLabel, songs, canGoLive, onStartLive,
  displays, selectedDisplayId, onDisplayChange,
  selectedConfidenceDisplayId, onConfidenceDisplayChange,
  confidenceOpen, onToggleConfidence,
}: {
  serviceLabel: string
  songs: LiveSong[]
  canGoLive: boolean
  onStartLive: () => void
  displays: { id: number; label: string; width: number; height: number; isPrimary: boolean }[]
  selectedDisplayId: number | undefined
  onDisplayChange: (id: number) => void
  selectedConfidenceDisplayId: number | undefined
  onConfidenceDisplayChange: (id: number) => void
  confidenceOpen: boolean
  onToggleConfidence: () => void
}) {
  const totalSlides = songs.reduce((sum, s) => sum + s.slides.filter(sl => sl.sectionType !== "blank").length, 0)
  const itemCount = songs.filter(s => s.itemType !== "section").length

  const mainDisplay = displays.find(d => d.id === selectedDisplayId)
  const confDisplay = displays.find(d => d.id === selectedConfidenceDisplayId)

  // Find the first real slide for the preview
  const firstSlide = useMemo(() => {
    for (const song of songs) {
      const slide = song.slides.find(s => s.sectionType !== "blank" && s.lines.filter(Boolean).length > 0)
      if (slide) return { song, slide }
    }
    return null
  }, [songs])

  const checks = [
    { label: `${itemCount} item${itemCount !== 1 ? "s" : ""} in lineup`, done: itemCount > 0, warn: itemCount === 0 },
    { label: "Output display selected", done: selectedDisplayId !== undefined, warn: false },
    { label: `Confidence monitor ${confidenceOpen ? "ON" : "OFF"}`, done: confidenceOpen, warn: false },
  ]

  return (
    <div className="h-full flex flex-col bg-background text-foreground overflow-hidden">
      {/* Header */}
      <div className="px-6 py-4 border-b border-border bg-card shrink-0 flex items-center gap-3">
        <div className="flex h-2 w-2 relative">
          <span className="relative inline-flex rounded-full h-2 w-2 bg-muted-foreground/40" />
        </div>
        <div className="min-w-0 flex-1">
          <span className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground">Pre-Flight Check</span>
          <p className="text-sm font-semibold text-foreground truncate">{serviceLabel}</p>
        </div>
      </div>

      {/* Body — two columns */}
      <div className="flex-1 flex min-h-0 overflow-hidden">

        {/* Left: checklist + routing */}
        <div className="w-[380px] shrink-0 border-r border-border flex flex-col p-6 gap-5 overflow-y-auto">

          {/* Checklist */}
          <div className="flex flex-col gap-2">
            <h3 className="text-[10px] font-black uppercase tracking-wider text-muted-foreground mb-1">Checklist</h3>
            {checks.map(c => (
              <div key={c.label} className="flex items-center gap-2.5">
                {c.done
                  ? <CheckCircle2 className="h-4 w-4 text-green-500 shrink-0" />
                  : c.warn
                    ? <AlertCircle className="h-4 w-4 text-amber-400 shrink-0" />
                    : <Circle className="h-4 w-4 text-muted-foreground/50 shrink-0" />
                }
                <span className={`text-[13px] ${c.done ? "text-foreground" : c.warn ? "text-amber-400" : "text-muted-foreground"}`}>
                  {c.label}
                </span>
              </div>
            ))}
          </div>

          <div className="h-px bg-border" />

          {/* Output routing — confirmation panel */}
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-2">
              <h3 className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">Output Routing</h3>
              <span className="text-[9px] font-semibold text-green-400 bg-green-500/10 border border-green-500/20 px-1.5 py-0.5 rounded-full leading-none">
                Saved
              </span>
            </div>

            {/* Main projection routing row */}
            <div className="rounded-lg border border-border bg-muted/20 p-3 flex flex-col gap-2">
              <div className="flex items-center gap-2 mb-0.5">
                <Tv className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                <span className="text-[11px] font-bold text-foreground">Main Projection</span>
                {mainDisplay && (
                  <span className="ml-auto text-[10px] text-muted-foreground shrink-0">
                    {mainDisplay.width}×{mainDisplay.height}
                  </span>
                )}
              </div>
              <select
                className={`w-full bg-input border rounded-md px-2.5 py-1.5 text-[12px] text-foreground cursor-pointer outline-none focus:border-primary/50 ${
                  selectedDisplayId !== undefined && !displays.find(d => d.id === selectedDisplayId)
                    ? "border-red-500/50"
                    : "border-border"
                }`}
                value={selectedDisplayId ?? ""}
                onChange={(e) => onDisplayChange(Number(e.target.value))}
              >
                {selectedDisplayId !== undefined && !displays.find(d => d.id === selectedDisplayId) && (
                  <option value={selectedDisplayId} disabled>
                    Saved display (not connected)
                  </option>
                )}
                {displays.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}{d.isPrimary ? " (Primary)" : ""} — {d.width}×{d.height}
                  </option>
                ))}
              </select>
            </div>

            {/* Confidence monitor routing row */}
            <div className="rounded-lg border border-border bg-muted/20 p-3 flex flex-col gap-2">
              <div className="flex items-center gap-2 mb-0.5">
                <span className={`h-2 w-2 rounded-full shrink-0 ${confidenceOpen ? "bg-amber-400" : "bg-muted-foreground/40"}`} />
                <span className="text-[11px] font-bold text-foreground">Confidence Monitor</span>
                {confDisplay && confidenceOpen && (
                  <span className="ml-auto text-[10px] text-muted-foreground shrink-0">
                    {confDisplay.width}×{confDisplay.height}
                  </span>
                )}
              </div>
              {/* Enable/disable toggle */}
              <button
                onClick={onToggleConfidence}
                className={`flex items-center gap-2 px-2.5 py-1.5 rounded-md border transition-all text-[12px] font-medium ${
                  confidenceOpen
                    ? "bg-amber-500/10 border-amber-500/40 text-amber-300"
                    : "bg-background border-border text-muted-foreground hover:text-foreground hover:bg-accent/30"
                }`}
              >
                <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${confidenceOpen ? "bg-amber-500/20 text-amber-400" : "bg-muted text-muted-foreground"}`}>
                  {confidenceOpen ? "ON" : "OFF"}
                </span>
                {confidenceOpen ? "Showing to presenter — click to disable" : "Click to enable"}
              </button>
              {/* Display picker — only shown when enabled */}
              {confidenceOpen && (
                <select
                  className={`w-full bg-input border rounded-md px-2.5 py-1.5 text-[12px] text-foreground cursor-pointer outline-none focus:border-primary/50 ${
                    selectedConfidenceDisplayId !== undefined && !displays.find(d => d.id === selectedConfidenceDisplayId)
                      ? "border-red-500/50"
                      : "border-border"
                  }`}
                  value={selectedConfidenceDisplayId ?? ""}
                  onChange={(e) => onConfidenceDisplayChange(Number(e.target.value))}
                >
                  {selectedConfidenceDisplayId !== undefined && !displays.find(d => d.id === selectedConfidenceDisplayId) && (
                    <option value={selectedConfidenceDisplayId} disabled>
                      Saved display (not connected)
                    </option>
                  )}
                  {displays.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.label}{d.isPrimary ? " (Primary)" : ""} — {d.width}×{d.height}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          {/* Stats */}
          {canGoLive && (
            <div className="flex gap-4 mt-auto pt-2">
              <div className="text-center">
                <p className="text-2xl font-black text-foreground">{itemCount}</p>
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Items</p>
              </div>
              <div className="h-full w-px bg-border" />
              <div className="text-center">
                <p className="text-2xl font-black text-foreground">{totalSlides}</p>
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Slides</p>
              </div>
            </div>
          )}
          {!canGoLive && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 flex items-start gap-2">
              <AlertCircle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
              <p className="text-xs text-amber-400">No items in this lineup. Add songs in the Builder first.</p>
            </div>
          )}
        </div>

        {/* Right: first slide preview */}
        <div className="flex-1 flex flex-col items-center justify-center gap-4 p-8">
          <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">First Slide</p>
          {firstSlide ? (
            <div className="w-full max-w-lg flex flex-col gap-2">
              <div
                className="relative overflow-hidden rounded-xl border-2 border-border bg-black w-full shadow-[0_0_32px_rgba(0,0,0,0.4)]"
                style={{ aspectRatio: "16/9", containerType: "inline-size" }}
              >
                {firstSlide.song.backgroundPath && (
                  <>
                    <img src={`${toFileUrl(firstSlide.song.backgroundPath)}`} className="absolute inset-0 w-full h-full object-cover" alt="" />
                    <div className="absolute inset-0" style={{ background: "rgba(0,0,0,0.45)" }} />
                  </>
                )}
                <div className="absolute inset-0 flex items-center justify-center px-8">
                  <p className="text-center font-bold leading-snug text-white" style={{ fontSize: "5cqw" }}>
                    {firstSlide.slide.lines.filter(Boolean).join("\n")}
                  </p>
                </div>
              </div>
              <p className="text-center text-[11px] text-muted-foreground">
                {firstSlide.song.title}
                {firstSlide.slide.sectionLabel ? ` · ${firstSlide.slide.sectionLabel}` : ""}
              </p>
            </div>
          ) : (
            <div className="w-full max-w-lg aspect-video rounded-xl border border-dashed border-border bg-muted/20 flex items-center justify-center">
              <p className="text-sm text-muted-foreground">No slides to preview</p>
            </div>
          )}
          <p className="text-[11px] text-muted-foreground/60 text-center max-w-xs">
            This is what the congregation will see the moment you go live.
          </p>
        </div>
      </div>

      {/* Bottom: big START LIVE button */}
      <div className="px-6 py-4 border-t border-border bg-card shrink-0">
        <button
          onClick={onStartLive}
          disabled={!canGoLive}
          className="w-full py-4 rounded-xl text-base font-black uppercase tracking-widest flex items-center justify-center gap-3 transition-all duration-150 disabled:opacity-40 disabled:cursor-not-allowed
            bg-green-600 hover:bg-green-500 text-white
            shadow-[0_0_24px_rgba(34,197,94,0.2)] hover:shadow-[0_0_32px_rgba(34,197,94,0.35)]
            active:scale-[0.99]"
        >
          <Play className="h-5 w-5 fill-white" />
          Start Live
        </button>
      </div>
    </div>
  )
}
