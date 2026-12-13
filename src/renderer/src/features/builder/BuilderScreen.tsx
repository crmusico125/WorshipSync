import { useEffect, useState, useMemo, useRef } from "react"
import {
  Plus, BookOpen, Trash2, Pencil,
  Radio, Eye, Music2, Calendar, Image as ImageIcon,
  Monitor, Timer, GripVertical, X, Megaphone,
  Play, Pause, SkipBack, SkipForward, Repeat, ListTodo, Layers, Check,
  Search, Loader2, ChevronDown, ChevronUp, ChevronRight, ChevronLeft, Folder, Shuffle, Type, Copy,
} from "lucide-react"
import {
  DndContext, closestCenter, PointerSensor, useSensor, useSensors,
  type DragEndEvent,
} from "@dnd-kit/core"
import {
  SortableContext, useSortable, verticalListSortingStrategy,
  horizontalListSortingStrategy, arrayMove,
} from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { useServiceStore, type LineupItem as LineupItemWithSong } from "../../store/useServiceStore"
import { parseMediaCollection, type MediaCollectionConfig } from "../../lib/mediaCollection"
import { useSongStore } from "../../store/useSongStore"
import LibraryModal from "../../components/LibraryModal"
import AddSongModal from "../../components/AddSongModal"
import EditLyricsModal from "../../components/EditLyricsModal"
import BackgroundPickerPanel from "../../components/BackgroundPickerPanel"
import PublishButton from "../../components/PublishButton"
import ImportUpdateButton from "../../components/ImportUpdateButton"
import { parseBibleGatewayText } from "../../lib/parseBibleGateway"
import { fetchBiblePassage, bibleResultToScriptureRef, FREE_TRANSLATIONS, fetchApiBibleTranslations, type BibleTranslation } from "../../lib/bibleApi"
import { fmtDur, toFileUrl, basenameOf } from "../../lib/utils"
import {
  TemplateManagerModal, getSectionColor,
  type SetlistTemplate, type SetlistTemplateItem,
} from "../../components/TemplateManagerModal"
import { useSetlistTemplates } from "../../hooks/useSetlistTemplates"
import AnnouncementCardsView from "../../components/AnnouncementCardsView"
import type { AnnouncementCard } from "../../../../../shared/types"

// ── Types ────────────────────────────────────────────────────────────────────

interface Slide {
  lines: string[]
  sectionLabel: string
  sectionType: string
  sectionId: number
}

interface ThemeStyle {
  fontFamily: string
  fontSize: number
  fontWeight: string
  textColor: string
  textAlign: "left" | "center" | "right"
  textPosition: "top" | "middle" | "bottom"
  overlayOpacity: number
  textShadowOpacity: number
  maxLinesPerSlide: number
}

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
}

const SECTION_BADGE_COLORS: Record<string, string> = {
  verse: "bg-green-600",
  chorus: "bg-blue-600",
  bridge: "bg-amber-600",
  "pre-chorus": "bg-violet-600",
  intro: "bg-slate-600",
  outro: "bg-slate-600",
  tag: "bg-red-600",
  interlude: "bg-slate-600",
}


function buildSlides(
  sections: { id: number; type: string; label: string; lyrics: string }[],
  maxLines = 2,
): Slide[] {
  const slides: Slide[] = []
  for (const sec of sections) {
    // Split into paragraphs on blank lines — each paragraph boundary forces a new slide
    const paragraphs: string[][] = []
    let current: string[] = []
    for (const line of sec.lyrics.split("\n")) {
      if (line.trim() === "") {
        if (current.length > 0) { paragraphs.push(current); current = [] }
      } else {
        current.push(line)
      }
    }
    if (current.length > 0) paragraphs.push(current)

    if (paragraphs.length === 0) {
      slides.push({
        lines: [""],
        sectionLabel: sec.label,
        sectionType: sec.type,
        sectionId: sec.id,
      })
      continue
    }
    for (const para of paragraphs) {
      for (let i = 0; i < para.length; i += maxLines) {
        slides.push({
          lines: para.slice(i, i + maxLines),
          sectionLabel: sec.label,
          sectionType: sec.type,
          sectionId: sec.id,
        })
      }
    }
  }
  return slides
}

function sectionsToLyrics(sections: { label: string; lyrics: string }[]): string {
  return sections.map(s => `[${s.label}]\n${s.lyrics}`).join("\n\n")
}

// ── Announcement style ────────────────────────────────────────────────────────

interface AnnouncementStyle {
  fontSize: number
  textColor: string
  accentColor: string
  fontWeight?: string   // kept for backward compat with old stored data
  textAlign?: string    // same
}

const DEFAULT_ANNOUNCEMENT_STYLE: AnnouncementStyle = {
  fontSize: 48,
  textColor: '#ffffff',
  accentColor: '#fbbf24',
}

const ANNOUNCEMENT_FONT_SIZES = [
  { label: 'S', value: 32 },
  { label: 'M', value: 48 },
  { label: 'L', value: 64 },
  { label: 'XL', value: 80 },
]

const ANNOUNCEMENT_TEXT_COLORS  = ['#ffffff', '#fef08a', '#93c5fd', '#86efac', '#fca5a5', '#e879f9']
const ANNOUNCEMENT_ACCENT_COLORS = ['#fbbf24', '#34d399', '#60a5fa', '#f472b6', '#a78bfa', '#fb923c']

function parseAnnouncementCards(raw: string | null | undefined): AnnouncementCard[] {
  if (!raw) return []
  try {
    const p = JSON.parse(raw)
    if (Array.isArray(p?.cards)) return p.cards
  } catch {}
  return raw.split('\n').filter(l => l.trim()).map((l, i) => ({ id: String(i), heading: l.trim() }))
}

function parseAnnouncementStyle(json: string | null | undefined): AnnouncementStyle {
  if (!json) return DEFAULT_ANNOUNCEMENT_STYLE
  try { return { ...DEFAULT_ANNOUNCEMENT_STYLE, ...JSON.parse(json) } } catch { return DEFAULT_ANNOUNCEMENT_STYLE }
}

// ── Custom Text ───────────────────────────────────────────────────────────────

interface CustomTextSlide {
  id: string
  text: string
}

function parseCustomTextSlides(raw: string | null | undefined): CustomTextSlide[] {
  if (!raw) return []
  try {
    const p = JSON.parse(raw)
    if (Array.isArray(p?.slides)) return p.slides
  } catch {}
  return []
}

function newCustomTextSlide(): CustomTextSlide {
  return { id: String(Date.now() + Math.random()), text: "" }
}

function newCard(): AnnouncementCard {
  return { id: String(Date.now() + Math.random()), heading: '', day: '', time: '', location: '', description: '' }
}

// ── Duration helpers ─────────────────────────────────────────────────────────

function estimateDuration(item: LineupItemWithSong, maxLinesPerSlide: number): number {
  if (item.itemType === 'section') return 0
  if (item.itemType === 'bible') return 0
  if (item.itemType === 'countdown') return 300
  if (item.itemType === 'scripture') {
    try { return (JSON.parse(item.scriptureRef ?? '{}').verses ?? []).length * 12 } catch { return 0 }
  }
  if (item.itemType === 'media') return 0
  if (item.itemType === 'media_collection') {
    const cfg = parseMediaCollection(item.mediaCollection)
    return cfg.autoAdvance ? cfg.items.length * cfg.intervalSeconds : 0
  }
  if (item.itemType === 'custom_text') return parseCustomTextSlides(item.customText).length * 15
  if (!item.song) return 0
  const sc = buildSlides(item.song.sections, maxLinesPerSlide).length
  return sc * 15
}

function fmtTotal(sec: number): string {
  const h = Math.floor(sec / 3600); const m = Math.floor((sec % 3600) / 60)
  return h > 0 ? `${h}h ${m > 0 ? `${m}m` : ''}`.trim() : `${m}m`
}

// ── Main Screen ──────────────────────────────────────────────────────────────

interface Props {
  serviceId: number | null
  onGoLive: () => void
  projectionOpen?: boolean
  onReturnToPresenter?: () => void
}

export default function BuilderScreen({ serviceId, onGoLive, projectionOpen, onReturnToPresenter }: Props) {
  const {
    selectedService, lineup, loadLineup, addSongToLineup, addCountdownToLineup,
    addScriptureToLineup, addMediaToLineup, addMediaCollectionToLineup,
    addAnnouncementToLineup, addBibleBrowserToLineup, addMusicPlayerToLineup, setMusicPlayerDir,
    removeSongFromLineup, loadServices, selectService,
    services, reorderLineup, updateStatus, updateService,
    patchLineupItemSectionOrder, patchImageScaleMode, setMediaLoop, addSectionToLineup,
    addCustomTextToLineup, updateCustomText, setDisplayRouting,
  } = useServiceStore()
  const { loadSongs } = useSongStore()

  const [showLibrary, setShowLibrary] = useState(false)
  const [showEditService, setShowEditService] = useState(false)
  const [showAddSong, setShowAddSong] = useState(false)
  const [showTemplates, setShowTemplates] = useState(false)
  const [applyingTemplate, setApplyingTemplate] = useState(false)
  const {
    templates, persistTemplates, handleDeleteTemplate, handleDuplicateTemplate,
    handleRenameTemplate, handleReorderTemplateItems, handleRemoveTemplateItem,
    handleAddTemplateItem, handleUpdateTemplateItem,
  } = useSetlistTemplates()
  const [editingItemId, setEditingItemId] = useState<number | null>(null)
  const [editingSectionId, setEditingSectionId] = useState<number | null>(null)
  const [sectionEditValue, setSectionEditValue] = useState("")
  const [selectedSongIdx, setSelectedSongIdx] = useState(0)
  const [previewSlideIdx, setPreviewSlideIdx] = useState(0)
  const [notesMap, setNotesMap] = useState<Record<number, string>>({})
  const notesTimers = useRef<Record<number, ReturnType<typeof setTimeout>>>({})
  const pendingThemeRef = useRef<Partial<ThemeStyle>>({})
  const themeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const announcementTimers = useRef<{ title?: ReturnType<typeof setTimeout>; content?: ReturnType<typeof setTimeout> }>({})
  const customTextTimers = useRef<{ title?: ReturnType<typeof setTimeout>; slides?: ReturnType<typeof setTimeout> }>({})
  const [scripturePasteText, setScripturePasteText] = useState("")
  const [scripturePasteOpen, setScripturePasteOpen] = useState(false)
  const [bibleQuery, setBibleQuery] = useState("")
  const [bibleTranslation, setBibleTranslation] = useState("web")
  const [bibleLoading, setBibleLoading] = useState(false)
  const [bibleError, setBibleError] = useState<string | null>(null)
  const [bibleApiKey, setBibleApiKey] = useState<string | null>(null)
  const [availableTranslations, setAvailableTranslations] = useState<BibleTranslation[]>(FREE_TRANSLATIONS)
  const [scriptureTextAlign, setScriptureTextAlign]     = useState<'left' | 'center'>('center')
  const [scriptureRefPosition, setScriptureRefPosition] = useState<'top' | 'bottom-right' | 'bottom-center' | 'hidden'>('bottom-right')

  useEffect(() => {
    window.worshipsync.appState.get().then((state: Record<string, any>) => {
      if (state.scriptureTextAlign)   setScriptureTextAlign(state.scriptureTextAlign as 'left' | 'center')
      if (state.scriptureRefPosition) setScriptureRefPosition(state.scriptureRefPosition as 'top' | 'bottom-right' | 'bottom-center' | 'hidden')
    }).catch(() => {})
  }, [])

  useEffect(() => {
    window.worshipsync.appState.getBibleApiKey().then(async key => {
      setBibleApiKey(key)
      if (key) {
        try {
          const keyed = await fetchApiBibleTranslations(key)
          const keyedLabels = new Set(keyed.map(t => t.label))
          const free = FREE_TRANSLATIONS.filter(t => !keyedLabels.has(t.label.toUpperCase()))
          setAvailableTranslations([...keyed, ...free])
          const niv = keyed.find(t => t.label === 'NIV')
          if (niv) setBibleTranslation(niv.id)
        } catch {
          // Fall back to free translations
        }
      }
    }).catch(() => {})
  }, [])

  // Media preview (builder — local only, no projection)
  const [previewVideoPlaying, setPreviewVideoPlaying] = useState(false)
  const [previewVideoTime, setPreviewVideoTime] = useState(0)
  const [previewVideoDuration, setPreviewVideoDuration] = useState(0)
  const [previewAudioPlaying, setPreviewAudioPlaying] = useState(false)
  const [previewAudioTime, setPreviewAudioTime] = useState(0)
  const [previewAudioDuration, setPreviewAudioDuration] = useState(0)
  const [previewWaveformBars, setPreviewWaveformBars] = useState<number[]>(new Array(64).fill(0))
  const [previewAudioLoop, setPreviewAudioLoop] = useState(false)
  const previewVideoRef = useRef<HTMLVideoElement | null>(null)
  const previewVideoTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const previewAudioRef = useRef<HTMLAudioElement | null>(null)
  const previewAudioTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const previewAudioCtxRef = useRef<AudioContext | null>(null)
  const previewAnalyserRef = useRef<AnalyserNode | null>(null)
  const previewVizFrameRef = useRef<number | null>(null)
  // Which sub-item of a media_collection is shown in the center preview —
  // clicking a file in the sidebar tree updates this.
  const [collectionPreviewIndex, setCollectionPreviewIndex] = useState(0)
  const suppressCollectionPreviewResetRef = useRef(false)
  // Music player — scanned folder contents + which file is loaded (reuses the
  // previewAudio* state/refs above, since only one preview plays at a time)
  const [scannedSongs, setScannedSongs] = useState<{ path: string; filename: string }[]>([])
  const scannedSongsRef = useRef<{ path: string; filename: string }[]>([])
  useEffect(() => { scannedSongsRef.current = scannedSongs }, [scannedSongs])
  const [scanningDir, setScanningDir] = useState(false)
  const [musicPlayerCurrentPath, setMusicPlayerCurrentPath] = useState<string | null>(null)

  // Theme data
  const [defaultTheme, setDefaultTheme] = useState<any>(null)
  const [defaultThemeBg, setDefaultThemeBg] = useState<string | null>(null)
  const [defaultAnnouncementThemeBg, setDefaultAnnouncementThemeBg] = useState<string | null>(null)

  const [themeOverrides, setThemeOverrides] = useState<Partial<ThemeStyle>>({})
  const [bgOverride, setBgOverride] = useState<string | null | undefined>(undefined)
  const [annPreviewTitle, setAnnPreviewTitle] = useState("")
  const [annCards, setAnnCards] = useState<AnnouncementCard[]>([])
  const [customTextSlides, setCustomTextSlides] = useState<CustomTextSlide[]>([])
  const [activeCustomTextSlideId, setActiveCustomTextSlideId] = useState<string | null>(null)
  const [pendingBgPath, setPendingBgPath] = useState<string | null | undefined>(undefined)
  const [savingBg, setSavingBg] = useState(false)
  const [arrangedSectionIds, setArrangedSectionIds] = useState<number[] | null>(null)
  const [arrangementChanged, setArrangementChanged] = useState(false)

  // ── Section inline edit ───────────────────────────────────────────────────

  const confirmSectionEdit = async () => {
    if (!editingSectionId) return
    const name = sectionEditValue.trim() || 'Section'
    await window.worshipsync.lineup.updateAnnouncement(editingSectionId, { title: name })
    if (selectedService) await loadLineup(selectedService.id)
    setEditingSectionId(null)
  }

  const cancelSectionEdit = async () => {
    if (!editingSectionId) return
    const idx = lineup.findIndex(i => i.id === editingSectionId)
    await removeSongFromLineup(editingSectionId)
    setEditingSectionId(null)
    if (idx >= 0 && selectedSongIdx >= idx) setSelectedSongIdx(Math.max(0, idx - 1))
  }

  // ── Load ─────────────────────────────────────────────────────────────────
  useEffect(() => {
    loadSongs()
    loadServices()
    window.worshipsync.themes.getDefault().then((t: any) => {
      setDefaultTheme(t)
      if (t?.settings) {
        try {
          const s = JSON.parse(t.settings)
          setDefaultThemeBg(s.backgroundPath ?? null)
          setDefaultAnnouncementThemeBg(s.announcementBackgroundPath ?? null)
        } catch {}
      }
    })
  }, [])

  // Stop all preview media on unmount (e.g. switching to live mode)
  useEffect(() => {
    return () => {
      if (previewVideoRef.current) { previewVideoRef.current.pause(); previewVideoRef.current.currentTime = 0; }
      if (previewVideoTimerRef.current) { clearInterval(previewVideoTimerRef.current); }
      if (previewVizFrameRef.current) { cancelAnimationFrame(previewVizFrameRef.current); }
      if (previewAudioRef.current) { previewAudioRef.current.pause(); previewAudioRef.current = null; }
      if (previewAudioTimerRef.current) { clearInterval(previewAudioTimerRef.current); }
      previewAudioCtxRef.current?.close();
    }
  }, [])

  useEffect(() => {
    if (serviceId && services.length > 0) {
      const service = services.find(s => s.id === serviceId)
      if (service) selectService(service)
    }
  }, [serviceId, services])

  // Reset selection when switching songs
  useEffect(() => {
    setPreviewSlideIdx(0)
    setThemeOverrides({})
    setBgOverride(undefined)
    setPendingBgPath(undefined)
    pendingThemeRef.current = {}
    stopPreviewMedia()
    if (themeTimerRef.current) { clearTimeout(themeTimerRef.current); themeTimerRef.current = null }
    // Load saved section order for this lineup item if present (not a pending change)
    const item = lineup[selectedSongIdx]
    if (item?.sectionOrder) {
      try { setArrangedSectionIds(JSON.parse(item.sectionOrder)) } catch { setArrangedSectionIds(null) }
    } else {
      setArrangedSectionIds(null)
    }
    setArrangementChanged(false)
    // Refresh default theme so changes made in ThemesScreen while builder was hidden are picked up
    window.worshipsync.themes.getDefault().then((t: any) => {
      setDefaultTheme(t)
      if (t?.settings) {
        try {
          const s = JSON.parse(t.settings)
          setDefaultThemeBg(s.backgroundPath ?? null)
          setDefaultAnnouncementThemeBg(s.announcementBackgroundPath ?? null)
        } catch {}
      }
    })
  }, [selectedSongIdx]) // eslint-disable-line react-hooks/exhaustive-deps

  // Seed notes from DB whenever lineup changes
  useEffect(() => {
    const map: Record<number, string> = {}
    lineup.forEach(item => { map[item.id] = item.notes ?? "" })
    setNotesMap(map)
  }, [lineup])

  // ── Derived ──────────────────────────────────────────────────────────────
  const isPast = selectedService
    ? new Date(selectedService.date + "T00:00:00") < new Date(new Date().toLocaleDateString("en-CA") + "T00:00:00")
    : false

  const defaultMaxLines = useMemo((): number => {
    if (defaultTheme?.settings) {
      try { return JSON.parse(defaultTheme.settings).maxLinesPerSlide ?? DEFAULT_THEME.maxLinesPerSlide } catch {}
    }
    return DEFAULT_THEME.maxLinesPerSlide
  }, [defaultTheme])

  const totalDurationSec = useMemo(
    () => lineup.reduce((sum, item) => sum + estimateDuration(item, defaultMaxLines), 0),
    [lineup, defaultMaxLines],
  )

  const currentItem = lineup[selectedSongIdx] ?? null
  const currentSong = currentItem?.song ?? null
  const currentItemIsMedia = currentItem?.itemType === 'media'

  // Sync announcement live-preview when selection changes
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (currentItem?.itemType === 'announcement') {
      setAnnPreviewTitle(currentItem.title ?? "")
      setAnnCards(parseAnnouncementCards(currentItem.scriptureRef))
    }
    if (currentItem?.itemType === 'custom_text') {
      const slides = parseCustomTextSlides(currentItem.customText)
      setCustomTextSlides(slides)
      setActiveCustomTextSlideId(slides[0]?.id ?? null)
    }
  }, [currentItem?.id])

  // Reset the collection preview pointer whenever the selected lineup item changes —
  // unless a sidebar sub-item click just explicitly picked one (see suppressCollectionPreviewResetRef).
  useEffect(() => {
    if (suppressCollectionPreviewResetRef.current) { suppressCollectionPreviewResetRef.current = false; return }
    setCollectionPreviewIndex(0)
  }, [currentItem?.id])

  // Scan the music player's folder whenever it's selected or the folder changes
  useEffect(() => {
    if (currentItem?.itemType !== 'music_player') return
    const dir = currentItem.musicPlayerDir
    setMusicPlayerCurrentPath(null)
    if (!dir) { setScannedSongs([]); return }
    setScanningDir(true)
    window.worshipsync.music.scanDirectory(dir)
      .then(setScannedSongs)
      .catch(() => setScannedSongs([]))
      .finally(() => setScanningDir(false))
  }, [currentItem?.id, currentItem?.itemType, currentItem?.musicPlayerDir])

  const songStyleOverrides: Partial<ThemeStyle> = useMemo(() => {
    if (!currentSong?.styleOverrides) return {}
    try { return JSON.parse(currentSong.styleOverrides) } catch { return {} }
  }, [currentSong?.styleOverrides])

  const effectiveTheme: ThemeStyle = useMemo(() => {
    let base = DEFAULT_THEME
    if (defaultTheme?.settings) {
      try { base = { ...DEFAULT_THEME, ...JSON.parse(defaultTheme.settings) } } catch {}
    }
    return { ...base, ...songStyleOverrides, ...themeOverrides }
  }, [defaultTheme, songStyleOverrides, themeOverrides])

  const arrangedSections = useMemo(() => {
    if (!currentSong) return []
    const ids = arrangedSectionIds ?? (() => {
      if (currentItem?.sectionOrder) {
        try { return JSON.parse(currentItem.sectionOrder) as number[] } catch {}
      }
      return null
    })()
    if (!ids) return currentSong.sections
    const ordered = ids.map(id => currentSong.sections.find(s => s.id === id)).filter(Boolean) as typeof currentSong.sections
    return ordered.length === currentSong.sections.length ? ordered : currentSong.sections
  }, [currentSong, arrangedSectionIds, currentItem])

  const slides = useMemo(
    () => arrangedSections.length ? buildSlides(arrangedSections, effectiveTheme.maxLinesPerSlide) : [],
    [arrangedSections, effectiveTheme.maxLinesPerSlide],
  )


  const scriptureVerses = useMemo<{ label: string; text: string }[]>(() => {
    if (currentItem?.itemType !== 'scripture') return []
    try { return JSON.parse(currentItem.scriptureRef ?? '{}').verses ?? [] } catch { return [] }
  }, [currentItem])

  // Reset paste textarea and search state when switching scripture items
  useEffect(() => {
    if (currentItem?.itemType === 'scripture') {
      setScripturePasteText("")
      setScripturePasteOpen(false)
      setBibleQuery("")
      setBibleError(null)
    }
  }, [currentItem?.id])

  const parsedScripture = useMemo(() => {
    if (!scripturePasteText.trim()) return null
    return parseBibleGatewayText(scripturePasteText)
  }, [scripturePasteText])

  // Debounced save: runs when parsedScripture changes, captures IDs synchronously
  useEffect(() => {
    if (!parsedScripture || !currentItem || currentItem.itemType !== 'scripture') return
    const itemId = currentItem.id
    const svcId = selectedService?.id
    const { book, chapter, version, verses, title } = parsedScripture
    const timer = setTimeout(async () => {
      const scriptureRef = JSON.stringify({
        verses: verses.map(v => ({
          label: `${book} ${chapter}:${v.number} ${version}`,
          text: v.text,
        }))
      })
      await window.worshipsync.lineup.updateScripture(itemId, { title, scriptureRef })
      if (svcId) loadLineup(svcId)
    }, 600)
    return () => clearTimeout(timer)
  }, [parsedScripture, currentItem?.id, selectedService?.id])

  async function handleBibleSearch(e?: React.FormEvent) {
    e?.preventDefault()
    if (!bibleQuery.trim() || !currentItem || currentItem.itemType !== 'scripture') return
    setBibleLoading(true)
    setBibleError(null)
    const itemId = currentItem.id
    const svcId = selectedService?.id
    try {
      const result = await fetchBiblePassage(bibleQuery.trim(), bibleTranslation, bibleApiKey)
      await window.worshipsync.lineup.updateScripture(itemId, {
        title: result.reference,
        scriptureRef: bibleResultToScriptureRef(result),
      })
      if (svcId) loadLineup(svcId)
    } catch (err) {
      setBibleError(err instanceof Error ? err.message : 'Failed to fetch passage')
    } finally {
      setBibleLoading(false)
    }
  }

  async function removeScriptureVerse(idx: number) {
    if (!currentItem || currentItem.itemType !== 'scripture') return
    const updated = scriptureVerses.filter((_, i) => i !== idx)
    await window.worshipsync.lineup.updateScripture(currentItem.id, {
      title: currentItem.title ?? 'Scripture',
      scriptureRef: JSON.stringify({ verses: updated }),
    })
    if (selectedService?.id) loadLineup(selectedService.id)
  }

  const currentSlide: Slide | null = useMemo(() => {
    if (currentItem?.itemType === 'scripture') {
      const v = scriptureVerses[previewSlideIdx]
      if (!v) return null
      return { lines: [v.text], sectionLabel: v.label.replace(/\b\w/g, c => c.toUpperCase()), sectionType: 'verse', sectionId: previewSlideIdx }
    }
    return slides[previewSlideIdx] ?? null
  }, [currentItem, scriptureVerses, slides, previewSlideIdx])

  const effectiveBg: string | null = useMemo(() => {
    if (bgOverride !== undefined) return bgOverride
    if (currentItem?.overrideBackgroundPath) return currentItem.overrideBackgroundPath
    if (currentSong?.backgroundPath) return currentSong.backgroundPath
    if (currentItem?.itemType === 'announcement' && defaultAnnouncementThemeBg) return defaultAnnouncementThemeBg
    return defaultThemeBg
  }, [currentSong, currentItem, defaultThemeBg, defaultAnnouncementThemeBg, bgOverride])

  // ── DnD sensors ──────────────────────────────────────────────────────────
  const sensors = useSensors(useSensor(PointerSensor, {
    activationConstraint: { distance: 4 },
  }))

  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const oldIndex = lineup.findIndex(l => l.id === active.id)
    const newIndex = lineup.findIndex(l => l.id === over.id)
    if (oldIndex === -1 || newIndex === -1) return
    const newIds = arrayMove(lineup.map(l => l.id), oldIndex, newIndex)
    await reorderLineup(newIds)
    if (selectedSongIdx === oldIndex) setSelectedSongIdx(newIndex)
    else if (selectedSongIdx > oldIndex && selectedSongIdx <= newIndex) setSelectedSongIdx(selectedSongIdx - 1)
    else if (selectedSongIdx < oldIndex && selectedSongIdx >= newIndex) setSelectedSongIdx(selectedSongIdx + 1)
  }

  // ── Actions ──────────────────────────────────────────────────────────────

  const handleCreated = async (songId: number) => {
    await loadSongs()
    await addSongToLineup(songId)
  }

  // ── Section-targeted insertion ────────────────────────────────────────────
  // When "+ Add Item" is clicked inside a section, we record that section's
  // lineup index. After any add completes (items append to end), we immediately
  // reorder them to sit just after the last item in the target section.
  const [insertAfterSectionIdx, setInsertAfterSectionIdx] = useState<number | null>(null)
  const [expandedCollectionIds, setExpandedCollectionIds] = useState<Set<number>>(new Set())

  const repositionAfterSection = async (sectionIdx: number, prevLen: number) => {
    const fresh = useServiceStore.getState().lineup
    if (fresh.length <= prevLen) return            // nothing was actually added
    if (sectionIdx >= prevLen) return              // section index out of range

    // Find the last item belonging to sectionIdx (stop at the next section)
    let insertAfterPos = sectionIdx
    for (let j = sectionIdx + 1; j < prevLen; j++) {
      if (fresh[j].itemType === 'section') break
      insertAfterPos = j
    }

    const newIds = fresh.slice(prevLen).map(i => i.id)
    const before  = fresh.slice(0, prevLen).map(i => i.id)
    before.splice(insertAfterPos + 1, 0, ...newIds)
    await reorderLineup(before)
  }

  const handleLibraryAdd = async (songIds: number[]) => {
    const prevLen = useServiceStore.getState().lineup.length
    for (const id of songIds) await addSongToLineup(id)
    if (insertAfterSectionIdx !== null) {
      await repositionAfterSection(insertAfterSectionIdx, prevLen)
    }
  }

  const handleAddMedia = async (path: string) => {
    const prevLen = useServiceStore.getState().lineup.length
    const filename = path.split("/").pop() ?? "Media"
    const isVideo = /\.(mp4|webm|mov)$/i.test(path)
    const isAudio = /\.(mp3|wav|ogg|m4a|aac|flac)$/i.test(path)
    const label = isVideo ? "Video" : isAudio ? "Audio" : "Image"
    await addMediaToLineup({ title: `${label}: ${filename}`, mediaPath: path })
    if (insertAfterSectionIdx !== null) {
      await repositionAfterSection(insertAfterSectionIdx, prevLen)
    }
  }

  const handleAddMediaCollection = async (paths: string[]) => {
    const prevLen = useServiceStore.getState().lineup.length
    await addMediaCollectionToLineup({ title: `Collection (${paths.length} items)`, items: paths })
    if (insertAfterSectionIdx !== null) {
      await repositionAfterSection(insertAfterSectionIdx, prevLen)
    }
  }

  const handleLyricsSave = async (newLyrics: string) => {
    if (!currentSong) return
    const typeMap: Record<string, string> = {
      verse: "verse", chorus: "chorus", bridge: "bridge", "pre-chorus": "pre-chorus",
      intro: "intro", outro: "outro", tag: "tag", interlude: "interlude",
    }
    const parsed: { type: string; label: string; lyrics: string; orderIndex: number }[] = []
    let currentType: string | null = null
    let currentLabel = ""
    let currentLines: string[] = []
    let idx = 0
    const flush = () => {
      if (!currentType) return
      parsed.push({
        type: currentType, label: currentLabel,
        lyrics: currentLines.join("\n").trimEnd(), orderIndex: idx++,
      })
      currentLines = []
    }
    for (const line of newLyrics.split("\n")) {
      const match = line.trim().match(/^\[(.+?)\]$/)
      if (match) {
        flush()
        const raw = match[1].toLowerCase().trim().replace(/\s*\d+$/, "")
        currentType = typeMap[raw] ?? "verse"
        currentLabel = match[1].trim()
      } else if (currentType !== null) {
        currentLines.push(line)
      }
    }
    flush()
    if (parsed.length > 0) {
      await window.worshipsync.songs.upsertSections(currentSong.id, parsed)
      if (selectedService) await loadLineup(selectedService.id)
    }
  }

  const markReady = async () => {
    if (!selectedService) return
    await updateStatus(selectedService.id, "ready")
  }

  const handleThemeChange = (key: keyof ThemeStyle, value: any) => {
    setThemeOverrides(prev => ({ ...prev, [key]: value }))
    pendingThemeRef.current = { ...pendingThemeRef.current, [key]: value }
    if (!currentSong) return
    if (themeTimerRef.current) clearTimeout(themeTimerRef.current)
    themeTimerRef.current = setTimeout(async () => {
      const existing: Partial<ThemeStyle> = currentSong.styleOverrides
        ? (() => { try { return JSON.parse(currentSong.styleOverrides) } catch { return {} } })()
        : {}
      const merged = { ...existing, ...pendingThemeRef.current }
      await window.worshipsync.songs.update(currentSong.id, { styleOverrides: JSON.stringify(merged) })
      await loadSongs()
    }, 600)
  }

  const handleThemeReset = async () => {
    if (!currentSong) return
    setThemeOverrides({})
    pendingThemeRef.current = {}
    if (themeTimerRef.current) { clearTimeout(themeTimerRef.current); themeTimerRef.current = null }
    await window.worshipsync.songs.update(currentSong.id, { styleOverrides: null })
    await loadSongs()
  }

  const stopPreviewMedia = () => {
    if (previewVideoRef.current) { previewVideoRef.current.pause(); previewVideoRef.current.currentTime = 0; }
    if (previewVideoTimerRef.current) { clearInterval(previewVideoTimerRef.current); previewVideoTimerRef.current = null; }
    setPreviewVideoPlaying(false); setPreviewVideoTime(0); setPreviewVideoDuration(0);
    if (previewVizFrameRef.current) { cancelAnimationFrame(previewVizFrameRef.current); previewVizFrameRef.current = null; }
    if (previewAudioRef.current) { previewAudioRef.current.pause(); previewAudioRef.current = null; }
    if (previewAudioTimerRef.current) { clearInterval(previewAudioTimerRef.current); previewAudioTimerRef.current = null; }
    previewAudioCtxRef.current?.close(); previewAudioCtxRef.current = null; previewAnalyserRef.current = null;
    setPreviewAudioPlaying(false); setPreviewAudioTime(0); setPreviewAudioDuration(0);
    setPreviewAudioLoop(false);
    setPreviewWaveformBars(new Array(64).fill(0));
  }

  const handleSectionDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const currentIds = arrangedSections.map(s => s.id)
    const oldIdx = currentIds.indexOf(Number(active.id))
    const newIdx = currentIds.indexOf(Number(over.id))
    if (oldIdx === -1 || newIdx === -1) return
    setArrangedSectionIds(arrayMove(currentIds, oldIdx, newIdx))
    setArrangementChanged(true)
  }

  const saveArrangementToSong = async () => {
    if (!currentSong || !arrangedSectionIds) return
    const updated = arrangedSectionIds.map((id, idx) => {
      const sec = currentSong.sections.find(s => s.id === id)!
      return { type: sec.type, label: sec.label, lyrics: sec.lyrics, orderIndex: idx }
    })
    await window.worshipsync.songs.upsertSections(currentSong.id, updated)
    await loadSongs()
    setArrangedSectionIds(null)
    setArrangementChanged(false)
  }

  const saveArrangementToLineup = async () => {
    if (!currentItem || !arrangedSectionIds) return
    patchLineupItemSectionOrder(currentItem.id, arrangedSectionIds)
    setArrangementChanged(false)
    setArrangedSectionIds(null)
    await window.worshipsync.lineup.setSectionOrder(currentItem.id, arrangedSectionIds)
  }

  // ── Setlist template handlers ────────────────────────────────────────────

  const handleNewTemplateFromLineup = async (): Promise<string | undefined> => {
    if (lineup.length === 0) return undefined
    const items: SetlistTemplateItem[] = lineup.map(item => ({
      itemType: item.itemType,
      songId: item.songId ?? undefined,
      songTitle: item.song?.title ?? item.title ?? undefined,
      title: item.title ?? undefined,
      scriptureRef: item.scriptureRef ?? undefined,
      mediaPath: item.mediaPath ?? undefined,
      customText: item.customText ?? undefined,
    }))
    const tpl: SetlistTemplate = {
      id: Date.now().toString(),
      name: "Untitled Template",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      items,
    }
    await persistTemplates([...templates, tpl])
    return tpl.id
  }

  const handleApplyTemplate = async (tpl: SetlistTemplate) => {
    if (lineup.length > 0 && !confirm(`Add ${tpl.items.length} item(s) from "${tpl.name}" to the end of the current lineup?`)) return
    setApplyingTemplate(true)
    for (const item of tpl.items) {
      if (item.itemType === 'song' && item.songId) {
        await addSongToLineup(item.songId).catch(() => {})
      } else if (item.itemType === 'countdown') {
        await addCountdownToLineup().catch(() => {})
      } else if (item.itemType === 'section') {
        await addSectionToLineup(item.title ?? 'Section').catch(() => {})
      } else if (item.itemType === 'scripture') {
        await addScriptureToLineup({ title: item.title ?? 'Scripture', scriptureRef: item.scriptureRef ?? '{}' }).catch(() => {})
      } else if (item.itemType === 'announcement') {
        await addAnnouncementToLineup({ title: item.title ?? 'Announcement', content: item.scriptureRef ?? '' }).catch(() => {})
      } else if (item.itemType === 'media' && item.mediaPath) {
        await addMediaToLineup({ title: item.title ?? 'Media', mediaPath: item.mediaPath }).catch(() => {})
      } else if (item.itemType === 'bible') {
        await addBibleBrowserToLineup().catch(() => {})
      } else if (item.itemType === 'music_player') {
        await addMusicPlayerToLineup().catch(() => {})
      } else if (item.itemType === 'custom_text') {
        const slides = parseCustomTextSlides(item.customText)
        await addCustomTextToLineup({
          title: item.title ?? 'Custom Text',
          slides: slides.length ? slides : [newCustomTextSlide()],
        }).catch(() => {})
      }
    }
    setApplyingTemplate(false)
    setShowTemplates(false)
  }

  // ── Empty state ──────────────────────────────────────────────────────────
  if (!selectedService) {
    return (
      <div className="h-full flex items-center justify-center bg-background text-foreground">
        <div className="text-center">
          <Calendar className="h-10 w-10 text-muted-foreground mx-auto mb-3" />
          <p className="text-sm text-muted-foreground mb-2">No service selected</p>
          <p className="text-xs text-muted-foreground">Go to Planner and pick a service to prepare</p>
        </div>
      </div>
    )
  }

  return (
    <div className="h-full flex flex-col overflow-hidden bg-background text-foreground">

      {/* ── Top bar ────────────────────────────────────────────────── */}
      <div
        className="h-14 border-b border-border flex items-center px-5 shrink-0 gap-3"
        style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
      >
        <div className="min-w-0 flex items-center gap-2" style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-bold text-foreground truncate">{selectedService.label}</h1>
              {!isPast && selectedService.status !== "ready" && (
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-muted text-muted-foreground shrink-0">DRAFT</span>
              )}
              {selectedService.status === "ready" && (
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-green-500/15 text-green-500 shrink-0">READY</span>
              )}
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              {new Date(selectedService.date + "T00:00:00").toLocaleDateString("en-US", {
                weekday: "short", month: "short", day: "numeric", year: "numeric",
              })}
              {totalDurationSec > 0 && <span> · {fmtTotal(totalDurationSec)}</span>}
            </p>
          </div>
          <button
            onClick={() => setShowEditService(true)}
            title="Edit service"
            className="shrink-0 h-6 w-6 rounded flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-accent/50 transition-colors"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="ml-auto flex items-center gap-2" style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}>
          {isPast ? (
            <span className="text-[11px] font-medium text-muted-foreground bg-muted px-2.5 py-1 rounded-md">View only · past service</span>
          ) : projectionOpen && onReturnToPresenter ? (
            <>
              <span className="inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-1 rounded-md bg-[hsl(var(--success)/0.14)] text-[hsl(var(--success))]">
                <span className="h-1.5 w-1.5 rounded-full bg-[hsl(var(--success))]" /> Show is live
              </span>
              <Button size="sm" className="gap-1.5 h-8 text-xs bg-red-600 hover:bg-red-700 text-white" onClick={onReturnToPresenter}>
                <Monitor className="h-3.5 w-3.5" /> Back to Presenter
              </Button>
            </>
          ) : (
            <>
              {selectedService.status !== "ready" && lineup.length > 0 && !isPast && (
                <Button variant="outline" size="sm" className="gap-1.5 h-8 text-xs" onClick={markReady}>
                  Mark Ready
                </Button>
              )}
              <Button
                variant="outline" size="sm"
                className="gap-1.5 h-8 text-xs"
                onClick={() => setShowTemplates(true)}
              >
                <ListTodo className="h-3.5 w-3.5" /> Templates
              </Button>
              <ImportUpdateButton
                syncUuid={selectedService.syncUuid}
                date={selectedService.date}
                variant="button"
                className="h-8 text-xs"
                onImported={() => loadLineup(selectedService.id)}
              />
              <PublishButton serviceId={selectedService.id} variant="button" className="h-8 text-xs" />
              <Button size="sm" className="gap-1.5 h-8 text-xs bg-red-600 hover:bg-red-700 text-white" disabled={lineup.length === 0} onClick={onGoLive}>
                <Radio className="h-3.5 w-3.5" /> Go Live
              </Button>
            </>
          )}
        </div>
      </div>

      {/* ── Main 3-column layout ─────────────────────────────────────── */}
      <div className="flex-1 flex overflow-hidden">

        {/* ─── LEFT: Lineup ──────────────────────────────────────────── */}
        <div className="w-64 shrink-0 border-r border-border flex flex-col bg-card">
          <div className="flex items-center justify-between px-4 py-2.5 shrink-0 border-b border-border">
            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Service Lineup</span>
            <span className="text-[10px] text-muted-foreground font-medium">
              {totalDurationSec > 0 ? fmtTotal(totalDurationSec) : `${lineup.length} items`}
            </span>
          </div>

          {/* "+ Add Section" always at the top of the list */}
          {!isPast && (
            <div className="px-3 py-2 border-b border-border shrink-0">
              <button
                onClick={async () => {
                  const beforeLen = lineup.length
                  await addSectionToLineup('')
                  const updated = useServiceStore.getState().lineup
                  const newItem = updated[beforeLen]
                  if (newItem) {
                    setEditingSectionId(newItem.id)
                    setSectionEditValue('')
                    setSelectedSongIdx(beforeLen)
                  }
                }}
                className="w-full flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground hover:text-foreground transition-colors py-1"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Section
              </button>
            </div>
          )}

          <div className="flex-1 overflow-y-auto">
            {lineup.length === 0 ? (
              /* ── Empty: guide toward sections first ── */
              <div className="flex flex-col items-center justify-center py-10 text-center px-4">
                <Layers className="h-8 w-8 text-muted-foreground mb-3" />
                <p className="text-xs font-medium text-foreground mb-1">Start with sections</p>
                <p className="text-[10px] text-muted-foreground leading-relaxed">
                  Click "Add Section" above to organize your service (Worship, Message, Closing…), then add items to each.
                </p>
              </div>
            ) : (
              (() => {
                // Precompute which items are under a section and section color index
                let inSection = false
                let sectionColorIdx = -1
                const underSection: boolean[] = []
                const sectionColor: number[] = []
                lineup.forEach(item => {
                  if (item.itemType === 'section') {
                    inSection = true
                    sectionColorIdx++
                    underSection.push(false)
                    sectionColor.push(sectionColorIdx)
                  } else {
                    underSection.push(inSection)
                    sectionColor.push(sectionColorIdx)
                  }
                })

                return (
                  <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                    <SortableContext items={lineup.map(l => l.id)} strategy={verticalListSortingStrategy}>
                      {lineup.map((item, i) => {
                        const isSelected = selectedSongIdx === i
                        const isSection = item.itemType === 'section'
                        const isCountdown = item.itemType === 'countdown'
                        const isScripture = item.itemType === 'scripture'
                        const isMedia = item.itemType === 'media'
                        const isMediaCollection = item.itemType === 'media_collection'
                        const isAnnouncement = item.itemType === 'announcement'
                        const isBible = item.itemType === 'bible'
                        const isMusicPlayer = item.itemType === 'music_player'
                        const isCustomText = item.itemType === 'custom_text'
                        const colorIdx = sectionColor[i] ?? 0

                        if (isSection) {
                          // Find items belonging to this section (until next section or end)
                          const sectionItems = (() => {
                            const items = []
                            for (let j = i + 1; j < lineup.length; j++) {
                              if (lineup[j].itemType === 'section') break
                              items.push(lineup[j])
                            }
                            return items
                          })()
                          const sectionDurSec = sectionItems.reduce((sum, si) => sum + estimateDuration(si, defaultMaxLines), 0)

                          return (
                            <SortableSectionHeader
                              key={item.id}
                              id={item.id}
                              title={item.title ?? 'Section'}
                              colorIdx={colorIdx}
                              isSelected={isSelected}
                              isPast={isPast}
                              isEditing={editingSectionId === item.id}
                              editValue={sectionEditValue}
                              duration={sectionDurSec}
                              onEditChange={setSectionEditValue}
                              onConfirm={confirmSectionEdit}
                              onCancel={cancelSectionEdit}
                              onSelect={() => setSelectedSongIdx(i)}
                              onDelete={() => {
                                if (confirm(`Remove section "${item.title ?? 'Section'}"?`)) {
                                  removeSongFromLineup(item.id)
                                  if (selectedSongIdx >= lineup.length - 1)
                                    setSelectedSongIdx(Math.max(0, lineup.length - 2))
                                }
                              }}
                              onAddItem={() => {
                                setInsertAfterSectionIdx(i)
                                setShowLibrary(true)
                              }}
                            />
                          )
                        }

                        return (
                          <SortableLineupItem
                            key={item.id}
                            id={item.id}
                            index={i}
                            isSelected={isSelected}
                            indent={underSection[i]}
                            colorIdx={underSection[i] ? colorIdx : -1}
                            title={isCountdown ? "Countdown Timer" : isBible ? "Bible Browser" : isMusicPlayer ? "Music Player" : isScripture || isMedia || isMediaCollection || isAnnouncement || isCustomText ? item.title ?? "—" : item.song?.title ?? "—"}
                            subtitle={(() => {
                              const dur = fmtDur(estimateDuration(item, defaultMaxLines))
                              const base = isCountdown ? "Countdown"
                                : isBible ? "Bible Browser"
                                : isScripture ? "Scripture"
                                : isMedia ? "Media"
                                : isMediaCollection ? "Collection"
                                : isMusicPlayer ? (item.musicPlayerDir ? basenameOf(item.musicPlayerDir) : "No folder set")
                                : isAnnouncement ? "Announcement"
                                : isCustomText ? "Custom Text"
                                : `${item.song?.artist || "Unknown"}${item.song?.key ? ` · ${item.song.key}` : ""}`
                              return dur ? `${base} · ${dur}` : base
                            })()}
                            isPast={isPast}
                            onSelect={() => setSelectedSongIdx(i)}
                            onDelete={() => {
                              const label = isCountdown ? "Countdown Timer" : isBible ? "Bible Browser" : isMusicPlayer ? "Music Player" : isScripture || isMedia || isMediaCollection || isAnnouncement || isCustomText ? item.title ?? "item" : item.song?.title ?? "item"
                              if (confirm(`Remove "${label}" from lineup?`)) {
                                removeSongFromLineup(item.id)
                                if (selectedSongIdx >= lineup.length - 1)
                                  setSelectedSongIdx(Math.max(0, lineup.length - 2))
                              }
                            }}
                            expandable={isMediaCollection}
                            isExpanded={expandedCollectionIds.has(item.id)}
                            onToggleExpand={() => setExpandedCollectionIds(prev => {
                              const next = new Set(prev)
                              next.has(item.id) ? next.delete(item.id) : next.add(item.id)
                              return next
                            })}
                          >
                            {isMediaCollection && (() => {
                              const cfg = parseMediaCollection(item.mediaCollection)
                              return (
                                <div className="pb-1">
                                  {cfg.items.map((p, mi) => {
                                    const filename = p.split("/").pop() ?? p
                                    const vid = /\.(mp4|webm|mov)$/i.test(p)
                                    const isPreviewed = isSelected && collectionPreviewIndex === mi
                                    return (
                                      <div
                                        key={`${item.id}-${mi}`}
                                        role="button"
                                        tabIndex={0}
                                        onClick={() => { suppressCollectionPreviewResetRef.current = true; setSelectedSongIdx(i); setCollectionPreviewIndex(mi) }}
                                        onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); suppressCollectionPreviewResetRef.current = true; setSelectedSongIdx(i); setCollectionPreviewIndex(mi) } }}
                                        className={`flex items-center gap-1.5 pl-9 pr-3 py-1 text-[11px] cursor-pointer transition-colors ${
                                          isPreviewed ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-accent/40 hover:text-foreground"
                                        }`}
                                      >
                                        <span className="text-[9px] text-muted-foreground/50 tabular-nums w-4 text-right shrink-0">{mi + 1}</span>
                                        {vid ? <Play className="h-2.5 w-2.5 shrink-0" /> : <ImageIcon className="h-2.5 w-2.5 shrink-0" />}
                                        <span className="flex-1 min-w-0 truncate" title={filename}>{filename}</span>
                                      </div>
                                    )
                                  })}
                                  {cfg.items.length === 0 && (
                                    <p className="pl-9 pr-3 py-1.5 text-[10px] text-muted-foreground/40">No items in this collection.</p>
                                  )}
                                </div>
                              )
                            })()}
                          </SortableLineupItem>
                        )
                      })}
                    </SortableContext>
                  </DndContext>
                )
              })()
            )}
          </div>
        </div>

        {/* ─── CENTER: Song editor + sections ────────────────────────── */}
        <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
          {currentItem?.itemType === 'section' ? (
            /* ── Section header editor ── */
            <>
              <div className="px-5 py-3 border-b border-border bg-card flex items-center gap-3 shrink-0">
                <Layers className="h-4 w-4 text-muted-foreground shrink-0" />
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Section</span>
              </div>
              <div className="flex-1 overflow-y-auto p-5 bg-muted/10">
                <div className="max-w-md flex flex-col gap-4">
                  <div>
                    <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block mb-1.5">Section Label</label>
                    <input
                      type="text"
                      defaultValue={currentItem.title ?? ''}
                      readOnly={isPast}
                      placeholder="e.g. Worship, Message, Pre-Service…"
                      onChange={(e) => {
                        const val = e.target.value
                        clearTimeout(announcementTimers.current.title)
                        announcementTimers.current.title = setTimeout(() => {
                          window.worshipsync.lineup.updateAnnouncement(currentItem.id, { title: val })
                            .then(() => { if (selectedService) loadLineup(selectedService.id) })
                        }, 400)
                      }}
                      className="w-full h-9 px-3 text-sm bg-background border border-border rounded-md outline-none focus:border-primary/50 transition-colors placeholder:text-muted-foreground/40"
                    />
                  </div>
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    Section labels are visual dividers in your lineup. They help organize the service flow but do not project anything to the screen.
                  </p>
                </div>
              </div>
            </>
          ) : currentItem?.itemType === 'countdown' ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center px-8">
              <Timer className="h-12 w-12 text-muted-foreground mb-4" />
              <h2 className="text-base font-bold mb-1">Countdown Timer</h2>
              <p className="text-sm text-muted-foreground max-w-xs">
                This countdown will count down to the service start time.
                Configure the start time and timezone in Settings.
              </p>
              <p className="text-xs text-muted-foreground mt-3">
                The countdown must be started manually in the Presenter screen to avoid accidental projection.
              </p>
            </div>
          ) : currentItem?.itemType === 'bible' ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center px-8">
              <BookOpen className="h-12 w-12 text-muted-foreground mb-4" />
              <h2 className="text-base font-bold mb-1">Bible Browser</h2>
              <p className="text-sm text-muted-foreground max-w-xs">
                A live scripture lookup station. Search any passage, compare translations, and project individual verses directly from the Presenter screen.
              </p>
              <p className="text-xs text-muted-foreground mt-3">
                No content to configure here — everything happens live.
              </p>
            </div>
          ) : currentItem?.itemType === 'announcement' ? (
            <>
              <div className="px-5 py-3 border-b border-border bg-card flex items-center gap-3 shrink-0">
                <Megaphone className="h-4 w-4 text-muted-foreground shrink-0" />
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Announcement</span>
              </div>
              <div className="flex-1 overflow-y-auto p-5 bg-muted/10">
                <div className="max-w-2xl flex flex-col gap-4">
                  {/* Slide heading */}
                  <div>
                    <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block mb-1.5">Slide Heading</label>
                    <input
                      type="text"
                      defaultValue={currentItem.title ?? ''}
                      readOnly={isPast}
                      placeholder="e.g. This Week at Grace Church"
                      onChange={(e) => {
                        const val = e.target.value
                        setAnnPreviewTitle(val)
                        clearTimeout(announcementTimers.current.title)
                        announcementTimers.current.title = setTimeout(() => {
                          window.worshipsync.lineup.updateAnnouncement(currentItem.id, { title: val })
                            .then(() => { if (selectedService) loadLineup(selectedService.id) })
                        }, 600)
                      }}
                      className="w-full h-9 px-3 text-sm bg-background border border-border rounded-md outline-none focus:border-primary/50 transition-colors placeholder:text-muted-foreground/40"
                    />
                  </div>

                  {/* Event cards */}
                  {(() => {
                    const saveCards = (next: AnnouncementCard[]) => {
                      setAnnCards(next)
                      window.worshipsync.lineup.updateAnnouncement(currentItem.id, { content: JSON.stringify({ cards: next }) })
                        .then(() => { if (selectedService) loadLineup(selectedService.id) })
                    }
                    const updateCard = (id: string, patch: Partial<AnnouncementCard>) => {
                      const next = annCards.map(c => c.id === id ? { ...c, ...patch } : c)
                      setAnnCards(next)
                      clearTimeout(announcementTimers.current.content)
                      announcementTimers.current.content = setTimeout(() => {
                        window.worshipsync.lineup.updateAnnouncement(currentItem.id, { content: JSON.stringify({ cards: next }) })
                          .then(() => { if (selectedService) loadLineup(selectedService.id) })
                      }, 500)
                    }
                    const moveCard = (idx: number, dir: -1 | 1) => {
                      const next = [...annCards]
                      const [item] = next.splice(idx, 1)
                      next.splice(idx + dir, 0, item)
                      saveCards(next)
                    }
                    return (
                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Events</label>
                          {!isPast && (
                            <button
                              onClick={() => saveCards([...annCards, newCard()])}
                              className="text-[10px] font-semibold text-primary hover:text-primary/80 flex items-center gap-0.5"
                            >
                              <Plus className="h-3 w-3" /> Add Event
                            </button>
                          )}
                        </div>
                        <div className="flex flex-col gap-3">
                          {annCards.length === 0 && (
                            <div className="text-[11px] text-muted-foreground text-center py-6 border border-dashed border-border rounded-lg">
                              No events yet — click "Add Event" to get started.
                            </div>
                          )}
                          {annCards.map((card, idx) => (
                            <div key={card.id} className="bg-background border border-border rounded-lg p-3 flex flex-col gap-2">
                              <div className="flex items-center gap-2">
                                <input
                                  type="text"
                                  value={card.heading}
                                  readOnly={isPast}
                                  placeholder="Event name"
                                  onChange={e => updateCard(card.id, { heading: e.target.value })}
                                  className="flex-1 h-8 px-2.5 text-sm font-semibold bg-muted/50 border border-border rounded outline-none focus:border-primary/50 placeholder:text-muted-foreground/40"
                                />
                                {!isPast && (
                                  <div className="flex items-center gap-1 shrink-0">
                                    <button onClick={() => idx > 0 && moveCard(idx, -1)} disabled={idx === 0}
                                      className="w-6 h-6 rounded flex items-center justify-center text-muted-foreground hover:text-foreground disabled:opacity-30">
                                      <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor"><path d="M6 2l4 5H2z"/></svg>
                                    </button>
                                    <button onClick={() => idx < annCards.length - 1 && moveCard(idx, 1)} disabled={idx === annCards.length - 1}
                                      className="w-6 h-6 rounded flex items-center justify-center text-muted-foreground hover:text-foreground disabled:opacity-30">
                                      <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor"><path d="M6 10L2 5h8z"/></svg>
                                    </button>
                                    <button onClick={() => saveCards(annCards.filter(c => c.id !== card.id))}
                                      className="w-6 h-6 rounded flex items-center justify-center text-muted-foreground hover:text-destructive">
                                      <X className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                )}
                              </div>
                              <div className="grid grid-cols-2 gap-2">
                                <input type="text" value={card.day ?? ''} readOnly={isPast} placeholder="Day (e.g. SUN)"
                                  onChange={e => updateCard(card.id, { day: e.target.value })}
                                  className="h-7 px-2 text-xs bg-muted/50 border border-border rounded outline-none focus:border-primary/50 placeholder:text-muted-foreground/40" />
                                <input type="text" value={card.time ?? ''} readOnly={isPast} placeholder="Time (e.g. 6:00 PM)"
                                  onChange={e => updateCard(card.id, { time: e.target.value })}
                                  className="h-7 px-2 text-xs bg-muted/50 border border-border rounded outline-none focus:border-primary/50 placeholder:text-muted-foreground/40" />
                              </div>
                              <input type="text" value={card.location ?? ''} readOnly={isPast} placeholder="Location (optional)"
                                onChange={e => updateCard(card.id, { location: e.target.value })}
                                className="h-7 px-2 text-xs bg-muted/50 border border-border rounded outline-none focus:border-primary/50 placeholder:text-muted-foreground/40" />
                              <input type="text" value={card.description ?? ''} readOnly={isPast} placeholder="Description (optional)"
                                onChange={e => updateCard(card.id, { description: e.target.value })}
                                className="h-7 px-2 text-xs bg-muted/50 border border-border rounded outline-none focus:border-primary/50 placeholder:text-muted-foreground/40" />
                            </div>
                          ))}
                        </div>
                      </div>
                    )
                  })()}

                  {/* Formatting */}
                  {(() => {
                    const annStyle = parseAnnouncementStyle(currentItem.itemStyle)
                    const saveStyle = (patch: Partial<AnnouncementStyle>) => {
                      const next = { ...annStyle, ...patch }
                      window.worshipsync.lineup.setItemStyle(currentItem.id, JSON.stringify(next))
                        .then(() => { if (selectedService) loadLineup(selectedService.id) })
                    }
                    return (
                      <div>
                        <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block mb-1.5">Formatting</label>
                        <div className="flex flex-wrap items-center gap-2 p-3 bg-background border border-border rounded-lg">
                          {/* Font size */}
                          {ANNOUNCEMENT_FONT_SIZES.map(({ label, value }) => (
                            <button key={value} onClick={() => saveStyle({ fontSize: value })}
                              className={`px-2.5 h-8 rounded text-xs font-semibold transition-colors ${annStyle.fontSize === value ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:bg-muted/80'}`}
                            >{label}</button>
                          ))}
                          <div className="w-px h-6 bg-border" />
                          {/* Text color */}
                          <span className="text-[10px] text-muted-foreground">Text</span>
                          {ANNOUNCEMENT_TEXT_COLORS.map(color => (
                            <button key={color} onClick={() => saveStyle({ textColor: color })} title={color}
                              className="w-5 h-5 rounded-full border-2 transition-all"
                              style={{ background: color, borderColor: annStyle.textColor === color ? 'hsl(var(--primary))' : 'transparent', boxShadow: annStyle.textColor === color ? '0 0 0 2px hsl(var(--background))' : 'none' }}
                            />
                          ))}
                          <div className="w-px h-6 bg-border" />
                          {/* Accent/badge color */}
                          <span className="text-[10px] text-muted-foreground">Badge</span>
                          {ANNOUNCEMENT_ACCENT_COLORS.map(color => (
                            <button key={color} onClick={() => saveStyle({ accentColor: color })} title={color}
                              className="w-5 h-5 rounded-full border-2 transition-all"
                              style={{ background: color, borderColor: annStyle.accentColor === color ? 'hsl(var(--primary))' : 'transparent', boxShadow: annStyle.accentColor === color ? '0 0 0 2px hsl(var(--background))' : 'none' }}
                            />
                          ))}
                        </div>
                      </div>
                    )
                  })()}
                </div>
              </div>
            </>
          ) : currentItem?.itemType === 'custom_text' ? (
            <>
              <div className="px-5 py-3 border-b border-border bg-card flex items-center gap-3 shrink-0">
                <Type className="h-4 w-4 text-muted-foreground shrink-0" />
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Custom Text</span>
              </div>
              <div className="flex-1 overflow-y-auto p-5 bg-muted/10">
                <div className="max-w-2xl flex flex-col gap-4">
                  {/* Item title — shown in the Run of Show only, never projected */}
                  <div>
                    <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block mb-1.5">Title</label>
                    <input
                      type="text"
                      defaultValue={currentItem.title ?? ''}
                      readOnly={isPast}
                      placeholder="e.g. God Is Now Here"
                      onChange={(e) => {
                        const val = e.target.value
                        clearTimeout(customTextTimers.current.title)
                        customTextTimers.current.title = setTimeout(() => {
                          updateCustomText(currentItem.id, { title: val })
                        }, 400)
                      }}
                      className="w-full h-9 px-3 text-sm bg-background border border-border rounded-md outline-none focus:border-primary/50 transition-colors placeholder:text-muted-foreground/40"
                    />
                    <p className="text-[11px] text-muted-foreground/70 mt-1.5">
                      For identification only — this title is never shown on the projected slide.
                    </p>
                  </div>

                  {/* Slides */}
                  {(() => {
                    const saveSlides = (next: CustomTextSlide[]) => {
                      setCustomTextSlides(next)
                      updateCustomText(currentItem.id, { slides: next })
                    }
                    const updateSlideText = (id: string, text: string) => {
                      const next = customTextSlides.map(s => s.id === id ? { ...s, text } : s)
                      setCustomTextSlides(next)
                      clearTimeout(customTextTimers.current.slides)
                      customTextTimers.current.slides = setTimeout(() => {
                        updateCustomText(currentItem.id, { slides: next })
                      }, 400)
                    }
                    const addSlide = () => {
                      const slide = newCustomTextSlide()
                      saveSlides([...customTextSlides, slide])
                      setActiveCustomTextSlideId(slide.id)
                    }
                    const duplicateSlide = (idx: number) => {
                      const copy = { ...customTextSlides[idx], id: String(Date.now() + Math.random()) }
                      const next = [...customTextSlides]
                      next.splice(idx + 1, 0, copy)
                      saveSlides(next)
                      setActiveCustomTextSlideId(copy.id)
                    }
                    const deleteSlide = (idx: number) => {
                      if (customTextSlides.length <= 1) return
                      saveSlides(customTextSlides.filter((_, i) => i !== idx))
                    }
                    const moveSlide = (idx: number, dir: -1 | 1) => {
                      const next = idx + dir
                      if (next < 0 || next >= customTextSlides.length) return
                      const arr = [...customTextSlides]
                      ;[arr[idx], arr[next]] = [arr[next], arr[idx]]
                      saveSlides(arr)
                    }
                    return (
                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                            Slides ({customTextSlides.length})
                          </label>
                          {!isPast && (
                            <button
                              onClick={addSlide}
                              className="text-[10px] font-semibold text-primary hover:text-primary/80 flex items-center gap-0.5"
                            >
                              <Plus className="h-3 w-3" /> Add Slide
                            </button>
                          )}
                        </div>
                        <div className="flex flex-col gap-3">
                          {customTextSlides.length === 0 && (
                            <div className="text-[11px] text-muted-foreground text-center py-6 border border-dashed border-border rounded-lg">
                              No slides yet — click "Add Slide" to get started.
                            </div>
                          )}
                          {customTextSlides.map((slide, idx) => (
                            <div
                              key={slide.id}
                              onClick={() => setActiveCustomTextSlideId(slide.id)}
                              className={`bg-background border rounded-lg p-3 flex gap-3 cursor-pointer transition-colors ${
                                activeCustomTextSlideId === slide.id ? "border-primary/50" : "border-border"
                              }`}
                            >
                              <div className="flex-1 min-w-0 flex flex-col gap-2">
                                <div className="flex items-center gap-2">
                                  <span className="text-[10px] font-mono text-muted-foreground/60 w-4 shrink-0">{idx + 1}</span>
                                  <textarea
                                    value={slide.text}
                                    readOnly={isPast}
                                    placeholder="Slide text…"
                                    rows={3}
                                    onClick={(e) => e.stopPropagation()}
                                    onChange={e => updateSlideText(slide.id, e.target.value)}
                                    className="flex-1 text-sm bg-muted/50 border border-border rounded px-2.5 py-1.5 resize-none outline-none focus:border-primary/50 placeholder:text-muted-foreground/40"
                                  />
                                </div>
                              </div>
                              {!isPast && (
                                <div className="flex flex-col items-center gap-1 shrink-0" onClick={e => e.stopPropagation()}>
                                  <button onClick={() => moveSlide(idx, -1)} disabled={idx === 0} title="Move up"
                                    className="w-6 h-6 rounded flex items-center justify-center text-muted-foreground hover:text-foreground disabled:opacity-30 disabled:cursor-not-allowed">
                                    <ChevronUp className="h-3.5 w-3.5" />
                                  </button>
                                  <button onClick={() => moveSlide(idx, 1)} disabled={idx === customTextSlides.length - 1} title="Move down"
                                    className="w-6 h-6 rounded flex items-center justify-center text-muted-foreground hover:text-foreground disabled:opacity-30 disabled:cursor-not-allowed">
                                    <ChevronDown className="h-3.5 w-3.5" />
                                  </button>
                                  <button onClick={() => duplicateSlide(idx)} title="Duplicate slide"
                                    className="w-6 h-6 rounded flex items-center justify-center text-muted-foreground hover:text-foreground">
                                    <Copy className="h-3.5 w-3.5" />
                                  </button>
                                  <button onClick={() => deleteSlide(idx)} disabled={customTextSlides.length <= 1} title="Delete slide"
                                    className="w-6 h-6 rounded flex items-center justify-center text-muted-foreground hover:text-destructive disabled:opacity-30 disabled:cursor-not-allowed">
                                    <X className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )
                  })()}

                  {/* Preview of the selected slide — matches projected formatting (center, white, dark) */}
                  {(() => {
                    const active = customTextSlides.find(s => s.id === activeCustomTextSlideId) ?? customTextSlides[0]
                    if (!active) return null
                    return (
                      <div>
                        <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block mb-1.5">Preview</label>
                        <div className="rounded-lg overflow-hidden border border-border bg-gray-900 p-4" style={{ aspectRatio: "16/9" }}>
                          <div className="flex items-center justify-center h-full">
                            <p className="text-sm font-bold text-white text-center leading-relaxed whitespace-pre-wrap">
                              {active.text || <span className="italic text-white/30">empty slide</span>}
                            </p>
                          </div>
                        </div>
                      </div>
                    )
                  })()}
                </div>
              </div>
            </>
          ) : currentItemIsMedia ? (
            (() => {
              const mediaPath = currentItem!.mediaPath ?? ''
              const isVideo = /\.(mp4|webm|mov)$/i.test(mediaPath)
              const isAudio = /\.(mp3|wav|ogg|m4a|aac|flac)$/i.test(mediaPath)
              const filename = mediaPath.split('/').pop() ?? currentItem!.title ?? 'Media'
              const ext = filename.split('.').pop()?.toUpperCase() ?? ''
              const fmt = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`

              if (isVideo) {
                const pct = previewVideoDuration ? (previewVideoTime / previewVideoDuration) * 100 : 0
                const handlePlay = () => {
                  const v = previewVideoRef.current; if (!v) return
                  v.play(); setPreviewVideoPlaying(true)
                  if (previewVideoTimerRef.current) clearInterval(previewVideoTimerRef.current)
                  previewVideoTimerRef.current = setInterval(() => setPreviewVideoTime(previewVideoRef.current?.currentTime ?? 0), 100)
                }
                const handlePause = () => { previewVideoRef.current?.pause(); setPreviewVideoPlaying(false); if (previewVideoTimerRef.current) { clearInterval(previewVideoTimerRef.current); previewVideoTimerRef.current = null } }
                const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => { if (!previewVideoDuration || !previewVideoRef.current) return; const r = e.currentTarget.getBoundingClientRect(); previewVideoRef.current.currentTime = Math.max(0, Math.min(previewVideoDuration, ((e.clientX - r.left) / r.width) * previewVideoDuration)); setPreviewVideoTime(previewVideoRef.current.currentTime) }
                const handleSkip = (d: number) => { if (!previewVideoRef.current) return; previewVideoRef.current.currentTime = Math.max(0, Math.min(previewVideoDuration, previewVideoRef.current.currentTime + d)); setPreviewVideoTime(previewVideoRef.current.currentTime) }
                return (
                  <>
                    <div className="px-5 py-3 border-b border-border bg-card flex items-center justify-between gap-4 shrink-0">
                      <div className="min-w-0">
                        <h1 className="text-base font-semibold truncate">{currentItem!.title?.replace(/^Video:\s*/i, '') ?? filename}</h1>
                        <div className="flex items-center gap-2 text-xs text-muted-foreground mt-0.5">
                          <span>Video</span><span>·</span><span className="tabular-nums">{fmt(previewVideoDuration)}</span><span>·</span><span>{ext}</span>
                        </div>
                      </div>
                    </div>
                    <div className="flex-1 flex flex-col items-center justify-center p-8 bg-muted/20 overflow-y-auto">
                      <div className="w-full max-w-2xl flex flex-col gap-5">
                        <div className="relative rounded-xl overflow-hidden bg-black border border-border shadow-md" style={{ aspectRatio: '16/9' }}>
                          <video ref={previewVideoRef} src={`${toFileUrl(mediaPath)}`} className="w-full h-full object-cover" playsInline preload="auto"
                            onLoadedMetadata={() => { const v = previewVideoRef.current; if (!v) return; setPreviewVideoDuration(v.duration); v.currentTime = 0.001 }}
                            onEnded={() => { setPreviewVideoPlaying(false); setPreviewVideoTime(0); if (previewVideoTimerRef.current) { clearInterval(previewVideoTimerRef.current); previewVideoTimerRef.current = null } }} />
                        </div>
                        <div className="flex flex-col gap-1.5">
                          <div className="relative flex items-center cursor-pointer group py-2" onClick={handleSeek}>
                            <div className="w-full h-1.5 bg-secondary rounded-full relative">
                              <div className="absolute left-0 top-0 h-full bg-primary rounded-full" style={{ width: `${pct}%` }} />
                              <div className="absolute top-1/2 -translate-y-1/2 w-3.5 h-3.5 bg-white border-2 border-primary rounded-full shadow-md -translate-x-1/2 opacity-0 group-hover:opacity-100 transition-opacity" style={{ left: `${pct}%` }} />
                            </div>
                          </div>
                          <div className="flex justify-between text-[11px] text-muted-foreground tabular-nums px-0.5">
                            <span>{fmt(previewVideoTime)}</span><span>{fmt(previewVideoDuration)}</span>
                          </div>
                        </div>
                        <div className="flex items-center justify-center gap-5">
                          <button onClick={() => handleSkip(-previewVideoDuration)} className="text-muted-foreground hover:text-foreground transition-colors"><SkipBack className="h-5 w-5" /></button>
                          <button onClick={() => handleSkip(-10)} className="text-muted-foreground hover:text-foreground transition-colors text-[11px] font-bold w-8 text-center">−10s</button>
                          <button onClick={previewVideoPlaying ? handlePause : handlePlay} className="w-14 h-14 rounded-full bg-primary text-primary-foreground flex items-center justify-center hover:bg-primary/90 active:scale-95 transition-all shadow-lg">
                            {previewVideoPlaying ? <Pause className="h-6 w-6 fill-current" /> : <Play className="h-6 w-6 fill-current ml-0.5" />}
                          </button>
                          <button onClick={() => handleSkip(10)} className="text-muted-foreground hover:text-foreground transition-colors text-[11px] font-bold w-8 text-center">+10s</button>
                          <button onClick={() => handleSkip(previewVideoDuration)} className="text-muted-foreground hover:text-foreground transition-colors"><SkipForward className="h-5 w-5" /></button>
                        </div>
                        <p className="text-center text-[11px] text-muted-foreground">Preview with audio · playback will stop when going live</p>
                      </div>
                    </div>
                  </>
                )
              }

              if (isAudio) {
                const pct = previewAudioDuration ? (previewAudioTime / previewAudioDuration) * 100 : 0
                const stopViz = () => { if (previewVizFrameRef.current) { cancelAnimationFrame(previewVizFrameRef.current); previewVizFrameRef.current = null } setPreviewWaveformBars(new Array(64).fill(0)) }
                const startViz = () => {
                  const analyser = previewAnalyserRef.current; if (!analyser) return
                  const data = new Uint8Array(analyser.frequencyBinCount)
                  const tick = () => { analyser.getByteFrequencyData(data); setPreviewWaveformBars(Array.from({ length: 64 }, (_, ii) => data[Math.floor((ii / 64) * data.length)] / 255)); previewVizFrameRef.current = requestAnimationFrame(tick) }
                  previewVizFrameRef.current = requestAnimationFrame(tick)
                }
                const ensureAudio = () => {
                  if (!previewAudioRef.current) {
                    previewAudioRef.current = new Audio(`${toFileUrl(mediaPath)}`)
                    previewAudioRef.current.onloadedmetadata = () => setPreviewAudioDuration(previewAudioRef.current?.duration ?? 0)
                    previewAudioRef.current.onended = () => { setPreviewAudioPlaying(false); setPreviewAudioTime(0); if (previewAudioTimerRef.current) { clearInterval(previewAudioTimerRef.current); previewAudioTimerRef.current = null } stopViz() }
                    const ctx = new AudioContext(); const analyser = ctx.createAnalyser(); analyser.fftSize = 256
                    ctx.createMediaElementSource(previewAudioRef.current).connect(analyser); analyser.connect(ctx.destination)
                    previewAudioCtxRef.current = ctx; previewAnalyserRef.current = analyser
                  }
                  return previewAudioRef.current
                }
                const handlePlay = () => { const a = ensureAudio(); previewAudioCtxRef.current?.resume(); a.loop = previewAudioLoop; a.play(); setPreviewAudioPlaying(true); if (previewAudioTimerRef.current) clearInterval(previewAudioTimerRef.current); previewAudioTimerRef.current = setInterval(() => setPreviewAudioTime(previewAudioRef.current?.currentTime ?? 0), 100); startViz() }
                const handlePause = () => { previewAudioRef.current?.pause(); setPreviewAudioPlaying(false); if (previewAudioTimerRef.current) { clearInterval(previewAudioTimerRef.current); previewAudioTimerRef.current = null } stopViz() }
                const handleToggleLoop = () => { const next = !previewAudioLoop; setPreviewAudioLoop(next); if (previewAudioRef.current) previewAudioRef.current.loop = next; setMediaLoop(currentItem!.id, next) }
                const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => { if (!previewAudioDuration || !previewAudioRef.current) return; const r = e.currentTarget.getBoundingClientRect(); previewAudioRef.current.currentTime = Math.max(0, Math.min(previewAudioDuration, ((e.clientX - r.left) / r.width) * previewAudioDuration)); setPreviewAudioTime(previewAudioRef.current.currentTime) }
                const handleSkip = (d: number) => { if (!previewAudioRef.current) return; previewAudioRef.current.currentTime = Math.max(0, Math.min(previewAudioDuration, previewAudioRef.current.currentTime + d)); setPreviewAudioTime(previewAudioRef.current.currentTime) }
                return (
                  <>
                    <div className="px-5 py-3 border-b border-border bg-card flex items-center justify-between gap-4 shrink-0">
                      <div className="min-w-0">
                        <h1 className="text-base font-semibold truncate">{currentItem!.title?.replace(/^Audio:\s*/i, '') ?? filename}</h1>
                        <div className="flex items-center gap-2 text-xs text-muted-foreground mt-0.5">
                          <span>Audio</span><span>·</span><span className="tabular-nums">{fmt(previewAudioDuration)}</span><span>·</span><span>{ext}</span>
                        </div>
                      </div>
                    </div>
                    <div className="flex-1 flex flex-col items-center justify-center p-8 bg-muted/20 overflow-y-auto">
                      <div className="w-full max-w-2xl flex flex-col gap-6">
                        <div className="relative rounded-xl overflow-hidden bg-black/70 border border-border/60" style={{ height: 160 }}>
                          <div className="absolute inset-0 flex items-center gap-[2px] px-4 py-5">
                            {previewWaveformBars.map((v, i) => (
                              <div key={i} className="flex-1 flex flex-col" style={{ height: '100%' }}>
                                <div className="flex-1 flex flex-col justify-end"><div className="w-full rounded-t-[1px] bg-primary" style={{ height: `${Math.max(3, v * 100)}%`, opacity: 0.85 }} /></div>
                                <div className="flex-1 flex flex-col justify-start"><div className="w-full rounded-b-[1px] bg-primary" style={{ height: `${Math.max(3, v * 100) * 0.55}%`, opacity: 0.35 }} /></div>
                              </div>
                            ))}
                          </div>
                        </div>
                        <div className="flex flex-col gap-1.5">
                          <div className="relative flex items-center cursor-pointer group py-2" onClick={handleSeek}>
                            <div className="w-full h-1.5 bg-secondary rounded-full relative">
                              <div className="absolute left-0 top-0 h-full bg-primary rounded-full" style={{ width: `${pct}%` }} />
                              <div className="absolute top-1/2 -translate-y-1/2 w-3.5 h-3.5 bg-white border-2 border-primary rounded-full shadow-md -translate-x-1/2 opacity-0 group-hover:opacity-100 transition-opacity" style={{ left: `${pct}%` }} />
                            </div>
                          </div>
                          <div className="flex justify-between text-[11px] text-muted-foreground tabular-nums px-0.5">
                            <span>{fmt(previewAudioTime)}</span><span>{fmt(previewAudioDuration)}</span>
                          </div>
                        </div>
                        <div className="flex items-center justify-center gap-5">
                          <button onClick={() => handleSkip(-previewAudioDuration)} className="text-muted-foreground hover:text-foreground transition-colors"><SkipBack className="h-5 w-5" /></button>
                          <button onClick={() => handleSkip(-10)} className="text-muted-foreground hover:text-foreground transition-colors text-[11px] font-bold w-8 text-center">−10s</button>
                          <button onClick={previewAudioPlaying ? handlePause : handlePlay} className="w-14 h-14 rounded-full bg-primary text-primary-foreground flex items-center justify-center hover:bg-primary/90 active:scale-95 transition-all shadow-lg">
                            {previewAudioPlaying ? <Pause className="h-6 w-6 fill-current" /> : <Play className="h-6 w-6 fill-current ml-0.5" />}
                          </button>
                          <button onClick={() => handleSkip(10)} className="text-muted-foreground hover:text-foreground transition-colors text-[11px] font-bold w-8 text-center">+10s</button>
                          <button onClick={() => handleSkip(previewAudioDuration)} className="text-muted-foreground hover:text-foreground transition-colors"><SkipForward className="h-5 w-5" /></button>
                          <button onClick={handleToggleLoop} title={previewAudioLoop ? "Loop on" : "Loop off"} className={`transition-colors ${previewAudioLoop ? "text-primary" : "text-muted-foreground hover:text-foreground"}`}>
                            <Repeat className="h-5 w-5" />
                          </button>
                        </div>
                        <p className="text-center text-[11px] text-muted-foreground">Preview only · loop setting carries over to the presenter</p>
                      </div>
                    </div>
                  </>
                )
              }

              // Image media
              const scaleMode = (currentItem!.imageScaleMode ?? 'contain') as 'cover' | 'contain' | 'stretch'
              return (
                <>
                  <div className="px-5 py-3 border-b border-border bg-card flex items-center justify-between gap-4 shrink-0">
                    <div className="min-w-0">
                      <h1 className="text-base font-semibold truncate">{currentItem!.title?.replace(/^Image:\s*/i, '') ?? filename}</h1>
                      <div className="flex items-center gap-2 text-xs text-muted-foreground mt-0.5">
                        <span>Image</span><span>·</span><span>{ext}</span>
                      </div>
                    </div>
                  </div>
                  <div className="flex-1 flex items-center justify-center p-4 bg-muted/20 min-h-0">
                    <div className="w-full h-full max-w-4xl flex items-center">
                      <div className="rounded-xl overflow-hidden border border-border bg-black shadow-md w-full" style={{ aspectRatio: '16/9' }}>
                        {mediaPath ? (
                          <img
                            src={`${toFileUrl(mediaPath)}`}
                            className="w-full h-full"
                            style={{ objectFit: scaleMode === 'stretch' ? 'fill' : scaleMode }}
                            alt=""
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center">
                            <ImageIcon className="h-16 w-16 text-muted-foreground/30" />
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </>
              )
            })()
          ) : currentItem?.itemType === 'media_collection' ? (
            /* ── Media Collection preview — click a file in the sidebar tree to focus it here.
                 Reuses the same video/image preview machinery as a standalone media item. ── */
            (() => {
              const cfg = parseMediaCollection(currentItem.mediaCollection)
              const items = cfg.items
              const idx = Math.min(collectionPreviewIndex, Math.max(0, items.length - 1))
              const path = items[idx] ?? null
              const isVideo = !!path && /\.(mp4|webm|mov)$/i.test(path)
              const filename = path ? (path.split('/').pop() ?? path) : ''
              const ext = filename.split('.').pop()?.toUpperCase() ?? ''
              const fmt = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`
              const goTo = (i: number) => setCollectionPreviewIndex(Math.max(0, Math.min(items.length - 1, i)))

              const navHeader = () => (
                <div className="px-5 py-3 border-b border-border bg-card flex items-center justify-between gap-4 shrink-0">
                  <div className="min-w-0 flex items-center gap-2">
                    <button onClick={() => goTo(idx - 1)} disabled={idx === 0} title="Previous item" className="shrink-0 text-muted-foreground hover:text-foreground disabled:opacity-25 disabled:cursor-not-allowed transition-colors">
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <div className="min-w-0">
                      <h1 className="text-base font-semibold truncate">{filename || 'Collection'}</h1>
                      <div className="flex items-center gap-2 text-xs text-muted-foreground mt-0.5">
                        <span>{isVideo ? 'Video' : 'Image'}</span><span>·</span><span>{ext}</span>
                        <span>·</span><span className="tabular-nums">{idx + 1} / {items.length}</span>
                      </div>
                    </div>
                    <button onClick={() => goTo(idx + 1)} disabled={idx === items.length - 1} title="Next item" className="shrink-0 text-muted-foreground hover:text-foreground disabled:opacity-25 disabled:cursor-not-allowed transition-colors">
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              )

              if (items.length === 0) {
                return (
                  <>
                    {navHeader()}
                    <div className="flex-1 flex flex-col items-center justify-center text-center px-8">
                      <Layers className="h-12 w-12 text-muted-foreground/30 mb-4" />
                      <p className="text-sm text-muted-foreground">No items in this collection yet — use "Add" in the settings panel.</p>
                    </div>
                  </>
                )
              }

              if (isVideo && path) {
                const pct = previewVideoDuration ? (previewVideoTime / previewVideoDuration) * 100 : 0
                const handlePlay = () => {
                  const v = previewVideoRef.current; if (!v) return
                  v.play(); setPreviewVideoPlaying(true)
                  if (previewVideoTimerRef.current) clearInterval(previewVideoTimerRef.current)
                  previewVideoTimerRef.current = setInterval(() => setPreviewVideoTime(previewVideoRef.current?.currentTime ?? 0), 100)
                }
                const handlePause = () => { previewVideoRef.current?.pause(); setPreviewVideoPlaying(false); if (previewVideoTimerRef.current) { clearInterval(previewVideoTimerRef.current); previewVideoTimerRef.current = null } }
                const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => { if (!previewVideoDuration || !previewVideoRef.current) return; const r = e.currentTarget.getBoundingClientRect(); previewVideoRef.current.currentTime = Math.max(0, Math.min(previewVideoDuration, ((e.clientX - r.left) / r.width) * previewVideoDuration)); setPreviewVideoTime(previewVideoRef.current.currentTime) }
                const handleSkip = (d: number) => { if (!previewVideoRef.current) return; previewVideoRef.current.currentTime = Math.max(0, Math.min(previewVideoDuration, previewVideoRef.current.currentTime + d)); setPreviewVideoTime(previewVideoRef.current.currentTime) }
                return (
                  <>
                    {navHeader()}
                    <div className="flex-1 flex flex-col items-center justify-center p-8 bg-muted/20 overflow-y-auto">
                      <div className="w-full max-w-2xl flex flex-col gap-5">
                        <div className="relative rounded-xl overflow-hidden bg-black border border-border shadow-md" style={{ aspectRatio: '16/9' }}>
                          <video
                            ref={previewVideoRef}
                            src={`${toFileUrl(path)}`}
                            className="w-full h-full object-cover"
                            playsInline preload="auto"
                            onLoadedMetadata={() => { const v = previewVideoRef.current; if (!v) return; setPreviewVideoDuration(v.duration); v.currentTime = 0.001 }}
                            onEnded={() => { setPreviewVideoPlaying(false); setPreviewVideoTime(0); if (previewVideoTimerRef.current) { clearInterval(previewVideoTimerRef.current); previewVideoTimerRef.current = null } }}
                          />
                        </div>
                        <div className="flex flex-col gap-1.5">
                          <div className="relative flex items-center cursor-pointer group py-2" onClick={handleSeek}>
                            <div className="w-full h-1.5 bg-secondary rounded-full relative">
                              <div className="absolute left-0 top-0 h-full bg-primary rounded-full" style={{ width: `${pct}%` }} />
                              <div className="absolute top-1/2 -translate-y-1/2 w-3.5 h-3.5 bg-white border-2 border-primary rounded-full shadow-md -translate-x-1/2 opacity-0 group-hover:opacity-100 transition-opacity" style={{ left: `${pct}%` }} />
                            </div>
                          </div>
                          <div className="flex justify-between text-[11px] text-muted-foreground tabular-nums px-0.5">
                            <span>{fmt(previewVideoTime)}</span><span>{fmt(previewVideoDuration)}</span>
                          </div>
                        </div>
                        <div className="flex items-center justify-center gap-5">
                          <button onClick={() => handleSkip(-previewVideoDuration)} className="text-muted-foreground hover:text-foreground transition-colors"><SkipBack className="h-5 w-5" /></button>
                          <button onClick={() => handleSkip(-10)} className="text-muted-foreground hover:text-foreground transition-colors text-[11px] font-bold w-8 text-center">−10s</button>
                          <button onClick={previewVideoPlaying ? handlePause : handlePlay} className="w-14 h-14 rounded-full bg-primary text-primary-foreground flex items-center justify-center hover:bg-primary/90 active:scale-95 transition-all shadow-lg">
                            {previewVideoPlaying ? <Pause className="h-6 w-6 fill-current" /> : <Play className="h-6 w-6 fill-current ml-0.5" />}
                          </button>
                          <button onClick={() => handleSkip(10)} className="text-muted-foreground hover:text-foreground transition-colors text-[11px] font-bold w-8 text-center">+10s</button>
                          <button onClick={() => handleSkip(previewVideoDuration)} className="text-muted-foreground hover:text-foreground transition-colors"><SkipForward className="h-5 w-5" /></button>
                        </div>
                        <p className="text-center text-[11px] text-muted-foreground">Preview only · playback resets when you switch items</p>
                      </div>
                    </div>
                  </>
                )
              }

              // Image item
              return (
                <>
                  {navHeader()}
                  <div className="flex-1 flex items-center justify-center p-4 bg-muted/20 min-h-0">
                    <div className="w-full h-full max-w-4xl flex items-center">
                      <div className="rounded-xl overflow-hidden border border-border bg-black shadow-md w-full" style={{ aspectRatio: '16/9' }}>
                        {path ? (
                          <img src={`${toFileUrl(path)}`} className="w-full h-full object-contain" alt="" />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center">
                            <ImageIcon className="h-16 w-16 text-muted-foreground/30" />
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </>
              )
            })()
          ) : currentItem?.itemType === 'music_player' ? (
            /* ── Music Player — browse a folder, play one file at a time, waveform on the current one ── */
            (() => {
              const dir = currentItem.musicPlayerDir
              const pct = previewAudioDuration ? (previewAudioTime / previewAudioDuration) * 100 : 0
              const fmt = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`

              const pickDir = async () => {
                const picked = await window.worshipsync.music.pickDirectory()
                if (picked) await setMusicPlayerDir(currentItem.id, picked)
              }

              const stopViz = () => { if (previewVizFrameRef.current) { cancelAnimationFrame(previewVizFrameRef.current); previewVizFrameRef.current = null } setPreviewWaveformBars(new Array(64).fill(0)) }
              const startViz = () => {
                const analyser = previewAnalyserRef.current; if (!analyser) return
                const data = new Uint8Array(analyser.frequencyBinCount)
                const tick = () => { analyser.getByteFrequencyData(data); setPreviewWaveformBars(Array.from({ length: 64 }, (_, ii) => data[Math.floor((ii / 64) * data.length)] / 255)); previewVizFrameRef.current = requestAnimationFrame(tick) }
                previewVizFrameRef.current = requestAnimationFrame(tick)
              }
              const stopCurrent = () => {
                previewAudioRef.current?.pause()
                if (previewAudioTimerRef.current) { clearInterval(previewAudioTimerRef.current); previewAudioTimerRef.current = null }
                stopViz()
                setPreviewAudioPlaying(false)
              }
              const playSong = (path: string) => {
                if (musicPlayerCurrentPath !== path) {
                  stopCurrent()
                  previewAudioRef.current = null
                  previewAudioCtxRef.current?.close()
                  previewAudioCtxRef.current = null
                  previewAnalyserRef.current = null
                  setMusicPlayerCurrentPath(path)
                  setPreviewAudioTime(0)
                  setPreviewAudioDuration(0)
                }
                let audio = previewAudioRef.current
                if (!audio) {
                  audio = new Audio(`${toFileUrl(path)}`)
                  audio.onloadedmetadata = () => setPreviewAudioDuration(audio!.duration ?? 0)
                  audio.onended = () => {
                    setPreviewAudioPlaying(false); setPreviewAudioTime(0)
                    if (previewAudioTimerRef.current) { clearInterval(previewAudioTimerRef.current); previewAudioTimerRef.current = null }
                    stopViz()
                    // Auto-advance — look the finished track up fresh (not the stale
                    // closure array) so a shuffle mid-playback is respected.
                    const list = scannedSongsRef.current
                    const idx = list.findIndex(s => s.path === path)
                    const next = idx >= 0 ? list[idx + 1] : undefined
                    if (next) playSong(next.path)
                  }
                  const ctx = new AudioContext()
                  const analyser = ctx.createAnalyser()
                  analyser.fftSize = 256
                  ctx.createMediaElementSource(audio).connect(analyser)
                  analyser.connect(ctx.destination)
                  previewAudioCtxRef.current = ctx
                  previewAnalyserRef.current = analyser
                  previewAudioRef.current = audio
                }
                previewAudioCtxRef.current?.resume()
                audio.play()
                setPreviewAudioPlaying(true)
                if (previewAudioTimerRef.current) clearInterval(previewAudioTimerRef.current)
                previewAudioTimerRef.current = setInterval(() => setPreviewAudioTime(previewAudioRef.current?.currentTime ?? 0), 100)
                startViz()
              }
              const togglePlay = (path: string) => {
                if (musicPlayerCurrentPath === path && previewAudioPlaying) stopCurrent()
                else playSong(path)
              }
              const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => {
                if (!previewAudioDuration || !previewAudioRef.current) return
                const r = e.currentTarget.getBoundingClientRect()
                previewAudioRef.current.currentTime = Math.max(0, Math.min(previewAudioDuration, ((e.clientX - r.left) / r.width) * previewAudioDuration))
                setPreviewAudioTime(previewAudioRef.current.currentTime)
              }
              const shufflePlaylist = () => {
                setScannedSongs(prev => {
                  const arr = [...prev]
                  for (let i = arr.length - 1; i > 0; i--) {
                    const j = Math.floor(Math.random() * (i + 1))
                    ;[arr[i], arr[j]] = [arr[j], arr[i]]
                  }
                  return arr
                })
              }

              return (
                <>
                  <div className="px-5 py-3 border-b border-border bg-card flex items-center justify-between gap-4 shrink-0">
                    <div className="min-w-0">
                      <h1 className="text-base font-semibold truncate">Music Player</h1>
                      <p className="text-xs text-muted-foreground truncate mt-0.5">{dir || 'No folder selected'}</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {scannedSongs.length > 1 && (
                        <Button variant="secondary" size="sm" className="gap-1.5 h-8 text-xs" onClick={shufflePlaylist} title="Reshuffle playlist order">
                          <Shuffle className="h-3.5 w-3.5" /> Shuffle
                        </Button>
                      )}
                      <Button variant="secondary" size="sm" className="gap-1.5 h-8 text-xs" onClick={pickDir}>
                        <Folder className="h-3.5 w-3.5" /> {dir ? 'Change Folder' : 'Choose Folder'}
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
                              <p className="text-xs font-semibold text-foreground truncate mb-2">{basenameOf(musicPlayerCurrentPath)}</p>
                              <div className="relative rounded-xl overflow-hidden bg-black/70 border border-border/60 cursor-pointer" style={{ height: 100 }} onClick={handleSeek}>
                                <div className="absolute inset-0 flex items-center gap-[2px] px-4 py-4">
                                  {previewWaveformBars.map((v, wi) => {
                                    const h = Math.max(3, v * 100)
                                    return (
                                      <div key={wi} className="flex-1 flex flex-col" style={{ height: '100%' }}>
                                        <div className="flex-1 flex flex-col justify-end"><div className="w-full rounded-t-[1px] bg-primary" style={{ height: `${h}%`, opacity: 0.85 }} /></div>
                                        <div className="flex-1 flex flex-col justify-start"><div className="w-full rounded-b-[1px] bg-primary" style={{ height: `${h * 0.55}%`, opacity: 0.35 }} /></div>
                                      </div>
                                    )
                                  })}
                                </div>
                                <div className="absolute left-0 top-0 h-full bg-white/5" style={{ width: `${pct}%` }} />
                              </div>
                              <div className="flex justify-between text-[10px] text-muted-foreground tabular-nums mt-1 px-0.5">
                                <span>{fmt(previewAudioTime)}</span><span>{fmt(previewAudioDuration)}</span>
                              </div>
                            </div>
                          </div>
                        )}

                        <div className="flex-1 overflow-y-auto p-2">
                          {scannedSongs.map(song => {
                            const isCurrent = musicPlayerCurrentPath === song.path
                            const isPlaying = isCurrent && previewAudioPlaying
                            return (
                              <button
                                key={song.path}
                                onClick={() => togglePlay(song.path)}
                                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg mb-0.5 text-left transition-colors ${isCurrent ? 'bg-primary/10' : 'hover:bg-accent/50'}`}
                              >
                                <div className={`h-8 w-8 shrink-0 rounded-full flex items-center justify-center ${isCurrent ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}>
                                  {isPlaying ? <Pause className="h-3.5 w-3.5 fill-current" /> : <Play className="h-3.5 w-3.5 fill-current ml-0.5" />}
                                </div>
                                <span className={`flex-1 min-w-0 truncate text-sm ${isCurrent ? 'text-primary font-medium' : 'text-foreground'}`}>{song.filename}</span>
                              </button>
                            )
                          })}
                        </div>
                      </>
                    )}
                  </div>
                </>
              )
            })()
          ) : currentItem?.itemType === 'scripture' ? (
            <>
              {/* Header */}
              <div className="px-5 py-3 border-b border-border bg-card flex items-center gap-3 shrink-0">
                <BookOpen className="h-4 w-4 text-muted-foreground shrink-0" />
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Scripture</span>
                {currentItem.title && currentItem.title !== 'Scripture' && (
                  <span className="text-sm font-semibold text-foreground truncate">{currentItem.title}</span>
                )}
              </div>

              <div className="flex-1 overflow-y-auto p-5 bg-muted/10">
                <div className="max-w-2xl flex flex-col gap-4">

                  {/* ── Search form ── */}
                  <form onSubmit={handleBibleSearch} className="flex flex-col gap-2">
                    <div className="flex gap-2">
                      <input
                        value={bibleQuery}
                        onChange={e => { setBibleQuery(e.target.value); setBibleError(null) }}
                        placeholder="e.g. John 3:16–17 or Psalm 23"
                        disabled={isPast || bibleLoading}
                        className="flex-1 min-w-0 px-3 py-2 text-sm bg-background border border-border rounded-md outline-none focus:border-primary/50 transition-colors placeholder:text-muted-foreground/40 disabled:opacity-50"
                      />
                      <select
                        value={bibleTranslation}
                        onChange={e => setBibleTranslation(e.target.value)}
                        disabled={isPast || bibleLoading}
                        className="px-2 py-2 text-xs bg-background border border-border rounded-md outline-none focus:border-primary/50 cursor-pointer disabled:opacity-50 shrink-0"
                      >
                        {availableTranslations.map(t => (
                          <option key={t.id} value={t.id}>{t.label}</option>
                        ))}
                      </select>
                    </div>
                    <Button
                      type="submit"
                      size="sm"
                      disabled={isPast || bibleLoading || !bibleQuery.trim()}
                      className="w-full gap-2"
                    >
                      {bibleLoading
                        ? <><Loader2 className="h-3.5 w-3.5 animate-spin" /> Fetching…</>
                        : <><Search className="h-3.5 w-3.5" /> Search & Add</>
                      }
                    </Button>
                  </form>

                  {/* Error */}
                  {bibleError && (
                    <div className="px-3 py-2.5 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 text-xs">
                      {bibleError}
                    </div>
                  )}

                  {/* Saved verse slides — click to preview, hover × to remove */}
                  {!bibleLoading && scriptureVerses.length > 0 && (
                    <div>
                      <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block mb-2">
                        {scriptureVerses.length} {scriptureVerses.length === 1 ? 'slide' : 'slides'} · click to preview
                      </label>
                      <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))" }}>
                        {scriptureVerses.map((v, i) => {
                          const isPreview = previewSlideIdx === i
                          return (
                            <div
                              key={i}
                              role="button"
                              onClick={() => setPreviewSlideIdx(i)}
                              className={`group relative rounded-lg overflow-hidden border-2 cursor-pointer transition-all ${isPreview ? "border-primary ring-2 ring-primary/30" : "border-border hover:border-primary/50"}`}
                            >
                              <div className="bg-gray-900 flex flex-col" style={{ aspectRatio: "16/9" }}>
                                <div className="flex-1 flex items-center justify-center px-2 py-1.5 min-h-0">
                                  <p className="text-[8px] text-white text-center leading-relaxed line-clamp-4">{v.text}</p>
                                </div>
                                <div className="px-2 pb-1.5 text-center">
                                  <p className="text-[7px] text-white/60 font-semibold truncate tracking-wide">{v.label.replace(/\b\w/g, c => c.toUpperCase())}</p>
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); removeScriptureVerse(i) }}
                                className="absolute top-1 right-1 opacity-0 group-hover:opacity-100 transition-opacity bg-black/70 hover:bg-red-600/90 rounded-full p-0.5"
                              >
                                <X className="h-2.5 w-2.5 text-white" />
                              </button>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  )}

                  {!bibleLoading && scriptureVerses.length === 0 && (
                    <div className="flex flex-col items-center justify-center py-8 text-center gap-2">
                      <BookOpen className="h-8 w-8 text-muted-foreground/30" />
                      <p className="text-xs text-muted-foreground">Search for a passage above to add slides</p>
                    </div>
                  )}

                  {/* ── Paste section (collapsible) ── */}
                  <div className="border-t border-border pt-3">
                    <button
                      type="button"
                      onClick={() => setScripturePasteOpen(o => !o)}
                      className="text-[11px] text-muted-foreground hover:text-foreground flex items-center gap-1.5 transition-colors"
                    >
                      <ChevronDown className={`h-3 w-3 transition-transform ${scripturePasteOpen ? 'rotate-180' : ''}`} />
                      Paste from BibleGateway
                    </button>
                    {scripturePasteOpen && (
                      <div className="mt-3 flex flex-col gap-3">
                        <textarea
                          value={scripturePasteText}
                          readOnly={isPast}
                          rows={6}
                          placeholder={"Paste scripture from biblegateway.com\n\nExample:\nJohn 3:16-17 New International Version\n16 For God so loved the world..."}
                          onChange={e => setScripturePasteText(e.target.value)}
                          className="w-full px-3 py-2.5 text-sm bg-background border border-border rounded-md outline-none focus:border-primary/50 transition-colors resize-none placeholder:text-muted-foreground/40 leading-relaxed"
                        />
                        {scripturePasteText.trim() && (
                          parsedScripture ? (
                            <div className="rounded-lg border border-border bg-card overflow-hidden">
                              <div className="px-4 py-2.5 border-b border-border flex items-center justify-between gap-3">
                                <div>
                                  <p className="text-sm font-semibold">{parsedScripture.title}</p>
                                  <p className="text-[11px] text-muted-foreground mt-0.5">
                                    {parsedScripture.verses.length} {parsedScripture.verses.length === 1 ? 'slide' : 'slides'} · saving automatically…
                                  </p>
                                </div>
                                <span className="text-[10px] font-bold bg-green-500/15 text-green-500 px-2 py-0.5 rounded-full shrink-0">Detected</span>
                              </div>
                              <div className="divide-y divide-border">
                                {parsedScripture.verses.map(v => (
                                  <div key={v.number} className="flex items-start gap-3 px-4 py-2.5">
                                    <span className="text-[11px] font-bold text-violet-400 shrink-0 w-5 pt-0.5">{v.number}</span>
                                    <p className="text-[12px] text-foreground leading-relaxed">{v.text}</p>
                                  </div>
                                ))}
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-center gap-2 px-3 py-2.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-400 text-xs">
                              Could not detect a reference. Make sure the text starts with something like "John 3:16" or "Psalm 23:1-6".
                            </div>
                          )
                        )}
                      </div>
                    )}
                  </div>

                </div>
              </div>
            </>
          ) : currentSong ? (
            <>
              {/* Song header */}
              <div className="px-5 py-3 border-b border-border bg-card shrink-0">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 mb-0.5">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Song</span>
                      {currentSong.ccliNumber && (
                        <span className="text-[10px] text-muted-foreground">CCLI #{currentSong.ccliNumber}</span>
                      )}
                    </div>
                    <h2 className="text-lg font-bold text-foreground truncate">{currentSong.title}</h2>
                    <p className="text-xs text-muted-foreground mt-0.5 truncate">
                      {currentSong.artist || "Unknown artist"}
                      {currentSong.key && ` · Key: ${currentSong.key}`}
                    </p>
                  </div>
                  {currentItem?.itemType === 'song' && !isPast && (
                    <Button variant="outline" size="sm" className="gap-1.5 h-8 text-xs shrink-0" onClick={() => setEditingItemId(currentItem!.id)}>
                      <Pencil className="h-3.5 w-3.5" /> Edit Lyrics
                    </Button>
                  )}
                </div>
              </div>

              {currentSong.sections.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center text-center px-8">
                  <Pencil className="h-10 w-10 text-muted-foreground mb-3" />
                  <p className="text-sm font-medium text-foreground mb-1">No lyrics yet</p>
                  <p className="text-xs text-muted-foreground mb-4">Add lyrics and sections to this song to build slides.</p>
                  {currentItem?.itemType === 'song' && !isPast && (
                    <Button size="sm" className="gap-1.5" onClick={() => setEditingItemId(currentItem!.id)}>
                      <Pencil className="h-3.5 w-3.5" /> Edit Lyrics
                    </Button>
                  )}
                </div>
              ) : (
                <>
                  {/* Section tabs — draggable to reorder */}
                  <div className="px-5 py-2.5 border-b border-border bg-card shrink-0">
                    <div className="flex items-center gap-2 mb-2">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Arrangement</span>
                      <span className="text-[10px] text-muted-foreground">· {slides.length} slides</span>
                      <span className="ml-auto text-[10px] text-muted-foreground/60 italic">Drag to reorder</span>
                    </div>
                    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleSectionDragEnd}>
                      <SortableContext items={arrangedSections.map(s => s.id)} strategy={horizontalListSortingStrategy}>
                        <div className="flex gap-1.5 flex-wrap">
                          {arrangedSections.map(section => (
                            <SortableSectionTab
                              key={section.id}
                              id={section.id}
                              label={section.label}
                              color={SECTION_BADGE_COLORS[section.type] ?? 'bg-slate-600'}
                            />
                          ))}
                        </div>
                      </SortableContext>
                    </DndContext>
                  </div>

                  {/* Pending arrangement action bar */}
                  {arrangementChanged && arrangedSectionIds && (
                    <div className="px-5 py-2 border-b border-border bg-amber-500/10 shrink-0 flex items-center gap-2">
                      <span className="text-[11px] text-amber-400 flex-1 font-medium">Arrangement changed</span>
                      <button onClick={() => { setArrangedSectionIds(null); setArrangementChanged(false) }} className="text-[11px] text-muted-foreground hover:text-foreground transition-colors">Reset</button>
                      <button onClick={saveArrangementToLineup} className="text-[11px] font-semibold px-2.5 py-1 rounded bg-background border border-border hover:bg-accent transition-colors">
                        This service only
                      </button>
                      <button onClick={saveArrangementToSong} className="text-[11px] font-semibold px-2.5 py-1 rounded bg-primary text-primary-foreground hover:bg-primary/90 transition-colors">
                        Save to song
                      </button>
                    </div>
                  )}

                  {/* Flat slide grid */}
                  <div className="flex-1 overflow-y-auto px-5 py-4">
                    <div className="grid gap-2.5" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))" }}>
                      {slides.map((slide, i) => {
                        const isPreview = previewSlideIdx === i
                        return (
                          <button
                            key={i}
                            onClick={() => setPreviewSlideIdx(i)}
                            className={`rounded-lg overflow-hidden border-2 transition-all ${
                              isPreview ? 'border-primary ring-2 ring-primary/30' : 'border-border hover:border-primary/50'
                            }`}
                          >
                            <div className="bg-gray-900 relative" style={{ aspectRatio: '16/9' }}>
                              <span className={`absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded text-[8px] font-bold uppercase text-white z-10 ${SECTION_BADGE_COLORS[slide.sectionType] ?? 'bg-slate-600'}`}>
                                {slide.sectionLabel}
                              </span>
                              <div className="absolute inset-0 flex items-center justify-center px-2">
                                <p className="text-[10px] text-white text-center leading-relaxed whitespace-pre-wrap">
                                  {slide.lines.join('\n') || ' '}
                                </p>
                              </div>
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                </>
              )}
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-center px-8">
              <Music2 className="h-12 w-12 text-muted-foreground mb-4" />
              <h2 className="text-base font-bold mb-1">Pick a song to edit</h2>
              <p className="text-sm text-muted-foreground mb-5 max-w-xs">
                Select a song from the lineup on the left, or add songs from your library.
              </p>
              <Button size="sm" className="gap-1.5" onClick={() => setShowLibrary(true)}>
                <BookOpen className="h-3.5 w-3.5" /> Browse Library
              </Button>
            </div>
          )}

        </div>

        {/* ─── RIGHT: Item Settings ──── */}
        <div className="w-[300px] shrink-0 border-l border-border flex flex-col bg-card overflow-hidden">
          <ItemSettingsPanel
            currentItem={currentItem}
            onScaleModeChange={(mode) => {
              if (!currentItem) return
              patchImageScaleMode(currentItem.id, mode)
            }}
            onDisplayRoutingChange={(routing) => {
              if (!currentItem) return
              setDisplayRouting(currentItem.id, routing)
            }}
            notes={notesMap[currentItem?.id ?? -1] ?? ""}
            onNotesChange={(val) => {
              if (!currentItem) return
              setNotesMap(prev => ({ ...prev, [currentItem.id]: val }))
              clearTimeout(notesTimers.current[currentItem.id])
              notesTimers.current[currentItem.id] = setTimeout(() => {
                window.worshipsync.lineup.setNotes(currentItem.id, val)
              }, 600)
            }}
            onNotesBlur={(val) => {
              if (!currentItem) return
              const id = currentItem.id
              clearTimeout(notesTimers.current[id])
              delete notesTimers.current[id]
              window.worshipsync.lineup.setNotes(id, val)
            }}
            slide={currentSlide}
            theme={effectiveTheme}
            bg={effectiveBg}
            canCustomize={!!currentSong || currentItem?.itemType === 'scripture' || currentItem?.itemType === 'announcement' || currentItem?.itemType === 'custom_text'}
            annPreviewTitle={annPreviewTitle}
            annCards={annCards}
            scriptureTextAlign={scriptureTextAlign}
            scriptureRefPosition={scriptureRefPosition}
            readOnly={isPast}
            isOverridden={(bgOverride !== undefined && bgOverride !== null) || !!currentItem?.overrideBackgroundPath}
            songStyleOverrides={currentSong ? songStyleOverrides : {}}
            onThemeChange={handleThemeChange}
            onThemeReset={currentSong ? handleThemeReset : undefined}
            onBgChange={(path) => {
              setBgOverride(path)
              if (currentSong) {
                // Songs: preview immediately, ask where to save
                setPendingBgPath(path)
              } else if (currentItem) {
                // Scripture / other non-song items: save to lineup item directly
                window.worshipsync.lineup.setOverrideBg(currentItem.id, path)
                  .then(() => { if (selectedService) loadLineup(selectedService.id) })
              }
            }}
            pendingBg={pendingBgPath !== undefined}
            savingBg={savingBg}
            onSaveBgToSong={currentSong ? async () => {
              setSavingBg(true)
              try {
                await window.worshipsync.backgrounds.setBackground(currentSong.id, pendingBgPath ?? null)
                // Clear any lineup-level override so the song background wins
                if (currentItem) await window.worshipsync.lineup.setOverrideBg(currentItem.id, null)
                await loadSongs()
                if (selectedService) await loadLineup(selectedService.id)
                setBgOverride(undefined)
                setPendingBgPath(undefined)
              } finally { setSavingBg(false) }
            } : undefined}
            onSaveBgToService={currentItem ? async () => {
              setSavingBg(true)
              try {
                await window.worshipsync.lineup.setOverrideBg(currentItem.id, pendingBgPath ?? null)
                if (selectedService) await loadLineup(selectedService.id)
                setPendingBgPath(undefined)
              } finally { setSavingBg(false) }
            } : undefined}
            onDiscardBg={() => {
              setBgOverride(undefined)
              setPendingBgPath(undefined)
            }}
          />
        </div>

      </div>

      {/* ── Modals ──────────────────────────────────────────────────── */}
      {showLibrary && (
        <LibraryModal
          onClose={() => { setShowLibrary(false); setInsertAfterSectionIdx(null) }}
          onAdd={handleLibraryAdd}
          onAddCountdown={async () => {
            const prevLen = useServiceStore.getState().lineup.length
            await addCountdownToLineup()
            if (insertAfterSectionIdx !== null) await repositionAfterSection(insertAfterSectionIdx, prevLen)
          }}
          onAddMedia={handleAddMedia}
          onAddMediaCollection={handleAddMediaCollection}
          onAddAnnouncement={async (title, content) => {
            const prevLen = useServiceStore.getState().lineup.length
            await addAnnouncementToLineup({ title, content })
            if (insertAfterSectionIdx !== null) await repositionAfterSection(insertAfterSectionIdx, prevLen)
          }}
          onAddCustomText={async (title) => {
            const prevLen = useServiceStore.getState().lineup.length
            await addCustomTextToLineup({ title, slides: [newCustomTextSlide()] })
            if (insertAfterSectionIdx !== null) await repositionAfterSection(insertAfterSectionIdx, prevLen)
          }}
          onAddBibleBrowser={async () => {
            const prevLen = useServiceStore.getState().lineup.length
            await addBibleBrowserToLineup()
            if (insertAfterSectionIdx !== null) await repositionAfterSection(insertAfterSectionIdx, prevLen)
          }}
          onAddMusicPlayer={async () => {
            const prevLen = useServiceStore.getState().lineup.length
            await addMusicPlayerToLineup()
            if (insertAfterSectionIdx !== null) await repositionAfterSection(insertAfterSectionIdx, prevLen)
          }}
          excludeIds={lineup.filter(item => item.songId != null).map(item => item.songId!)}
        />
      )}
      {showAddSong && (
        <AddSongModal
          onClose={() => setShowAddSong(false)}
          onCreated={handleCreated}
        />
      )}
      {editingItemId !== null && currentSong && (
        <EditLyricsModal
          songTitle={currentSong.title}
          artist={currentSong.artist}
          initialLyrics={sectionsToLyrics(currentSong.sections)}
          onClose={() => setEditingItemId(null)}
          onSave={handleLyricsSave}
        />
      )}
      {showEditService && selectedService && (
        <EditServiceModal
          label={selectedService.label}
          date={selectedService.date}
          onClose={() => setShowEditService(false)}
          onSave={async (label, date) => {
            await updateService(selectedService.id, { label, date })
            setShowEditService(false)
          }}
        />
      )}
      {showTemplates && (
        <TemplateManagerModal
          templates={templates}
          lineupCount={lineup.length}
          applyingTemplate={applyingTemplate}
          onClose={() => setShowTemplates(false)}
          onNewFromLineup={handleNewTemplateFromLineup}
          onApply={handleApplyTemplate}
          onDelete={handleDeleteTemplate}
          onDuplicate={handleDuplicateTemplate}
          onRename={handleRenameTemplate}
          onReorderItems={handleReorderTemplateItems}
          onRemoveItem={handleRemoveTemplateItem}
          onAddItem={handleAddTemplateItem}
          onUpdateItem={handleUpdateTemplateItem}
        />
      )}
    </div>
  )
}

// ── Sortable Section Tab ─────────────────────────────────────────────────────

function SortableSectionTab({ id, label, color }: { id: number; label: string; color: string }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id })
  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.4 : 1 }}
      className={`${color} text-white text-[10px] font-bold px-2 py-0.5 rounded cursor-grab active:cursor-grabbing touch-none select-none`}
    >
      {label}
    </div>
  )
}

// ── Media Collection Settings (items, reorder, auto-advance) ────────────────

function MediaCollectionSettings({ item, readOnly }: { item: LineupItemWithSong; readOnly?: boolean }) {
  const setMediaCollectionConfig = useServiceStore(state => state.setMediaCollectionConfig)
  const [adding, setAdding] = useState(false)
  const config = parseMediaCollection(item.mediaCollection)

  const patch = (p: Partial<MediaCollectionConfig>) => setMediaCollectionConfig(item.id, p)

  const moveItem = (idx: number, dir: -1 | 1) => {
    const next = idx + dir
    if (next < 0 || next >= config.items.length) return
    const items = [...config.items]
    ;[items[idx], items[next]] = [items[next], items[idx]]
    patch({ items })
  }

  const removeItem = (idx: number) => patch({ items: config.items.filter((_, i) => i !== idx) })

  const addMore = async () => {
    setAdding(true)
    try {
      const picked: string[] = await window.worshipsync.backgrounds.pickImages()
      // Audio isn't supported inside a collection — filter it out so it doesn't
      // silently break as a broken thumbnail.
      const paths = picked.filter(p => !/\.(mp3|wav|ogg|m4a|aac|flac)$/i.test(p))
      if (paths.length > 0) patch({ items: [...config.items, ...paths] })
    } finally {
      setAdding(false)
    }
  }

  const Toggle = ({ checked, onChange }: { checked: boolean; onChange: () => void }) => (
    <button
      onClick={onChange}
      disabled={readOnly}
      role="switch"
      aria-checked={checked}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors focus:outline-none disabled:opacity-40 ${
        checked ? "bg-primary border-primary" : "bg-muted border-border"
      }`}
    >
      <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${checked ? "translate-x-5" : "translate-x-1"}`} />
    </button>
  )

  return (
    <div className="px-4 py-3 border-b border-border">
      <div className="flex items-center justify-between mb-2">
        <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
          Collection ({config.items.length} {config.items.length === 1 ? "item" : "items"})
        </label>
        {!readOnly && (
          <button
            onClick={addMore}
            disabled={adding}
            className="flex items-center gap-1 text-[10px] font-semibold text-primary hover:text-primary/80 transition-colors disabled:opacity-40"
          >
            {adding ? <Loader2 className="h-3 w-3 animate-spin" /> : <Plus className="h-3 w-3" />}
            Add
          </button>
        )}
      </div>

      <div className="space-y-1 mb-3 max-h-48 overflow-y-auto">
        {config.items.map((path, idx) => {
          const filename = path.split("/").pop() ?? path
          const isVideo = /\.(mp4|webm|mov)$/i.test(path)
          return (
            <div key={`${path}-${idx}`} className="flex items-center gap-1.5 bg-background border border-border rounded-md px-2 py-1.5">
              <span className="text-[10px] text-muted-foreground/50 tabular-nums w-4 text-right shrink-0">{idx + 1}</span>
              {isVideo ? <Play className="h-3 w-3 text-muted-foreground shrink-0" /> : <ImageIcon className="h-3 w-3 text-muted-foreground shrink-0" />}
              <span className="flex-1 min-w-0 truncate text-[11px] text-foreground" title={filename}>{filename}</span>
              {!readOnly && (
                <div className="flex items-center gap-0.5 shrink-0">
                  <button onClick={() => moveItem(idx, -1)} disabled={idx === 0} title="Move up" className="p-0.5 text-muted-foreground/50 hover:text-foreground disabled:opacity-20 disabled:cursor-not-allowed transition-colors">
                    <ChevronUp className="h-3 w-3" />
                  </button>
                  <button onClick={() => moveItem(idx, 1)} disabled={idx === config.items.length - 1} title="Move down" className="p-0.5 text-muted-foreground/50 hover:text-foreground disabled:opacity-20 disabled:cursor-not-allowed transition-colors">
                    <ChevronDown className="h-3 w-3" />
                  </button>
                  <button onClick={() => removeItem(idx)} title="Remove from collection" className="p-0.5 text-muted-foreground/50 hover:text-destructive transition-colors">
                    <X className="h-3 w-3" />
                  </button>
                </div>
              )}
            </div>
          )
        })}
        {config.items.length === 0 && (
          <p className="text-[11px] text-muted-foreground/40 text-center py-3">No items yet — click Add.</p>
        )}
      </div>

      <label className="flex items-center justify-between mb-2">
        <span className="text-[11px] font-medium text-foreground">Auto-advance</span>
        <Toggle checked={config.autoAdvance} onChange={() => patch({ autoAdvance: !config.autoAdvance })} />
      </label>

      {config.autoAdvance && (
        <>
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] text-muted-foreground">Seconds per image</span>
            <input
              type="number"
              min={1}
              max={300}
              value={config.intervalSeconds}
              disabled={readOnly}
              onChange={e => {
                const n = parseInt(e.target.value)
                if (n >= 1) patch({ intervalSeconds: n })
              }}
              className="w-14 h-6 px-1.5 text-[11px] text-center bg-background border border-border rounded focus:outline-none focus:ring-1 focus:ring-primary [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
            />
          </div>
          <p className="text-[10px] text-muted-foreground/40 leading-relaxed mb-2">
            Videos advance automatically when they finish playing, regardless of this setting.
          </p>
          <label className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-foreground">Loop back to start</span>
            <Toggle checked={config.loop} onChange={() => patch({ loop: !config.loop })} />
          </label>
        </>
      )}
    </div>
  )
}

// ── Item Settings Panel (Right Sidebar) ─────────────────────────────────────

function ItemSettingsPanel({
  currentItem, notes, onNotesChange, onNotesBlur,
  slide, theme, bg, canCustomize, readOnly, isOverridden,
  pendingBg, savingBg, onSaveBgToSong, onSaveBgToService, onDiscardBg,
  songStyleOverrides, onThemeChange, onThemeReset, onBgChange, onScaleModeChange, onDisplayRoutingChange,
  annPreviewTitle, annCards, scriptureTextAlign, scriptureRefPosition,
}: {
  currentItem: LineupItemWithSong | null
  notes: string
  onNotesChange: (val: string) => void
  onNotesBlur: (val: string) => void
  slide: Slide | null
  theme: ThemeStyle
  bg: string | null
  canCustomize: boolean
  readOnly?: boolean
  isOverridden: boolean
  pendingBg: boolean
  savingBg: boolean
  onSaveBgToSong?: () => void
  onSaveBgToService?: () => void
  onDiscardBg: () => void
  songStyleOverrides: Partial<ThemeStyle>
  onThemeChange: (key: keyof ThemeStyle, value: any) => void
  onThemeReset?: () => void
  onBgChange: (path: string | null) => void
  onScaleModeChange: (mode: 'cover' | 'contain' | 'stretch') => void
  onDisplayRoutingChange: (routing: 'default' | 'stage_only' | 'both_screens' | null) => void
  annPreviewTitle?: string
  annCards?: AnnouncementCard[]
  scriptureTextAlign?: 'left' | 'center'
  scriptureRefPosition?: 'top' | 'bottom-right' | 'bottom-center' | 'hidden'
}) {
  const [showBgPicker, setShowBgPicker] = useState(false)

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <div className="px-4 py-2.5 border-b border-border shrink-0">
        <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Item Settings</span>
      </div>
      <div className="flex-1 overflow-y-auto">

        {/* Cue Notes */}
        <div className="px-4 py-3 border-b border-border">
          <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block mb-2">Cue Notes</label>
          <textarea
            value={notes}
            onChange={e => onNotesChange(e.target.value)}
            onBlur={e => onNotesBlur(e.target.value)}
            placeholder={readOnly ? "No notes." : "Keys start softly. Full band on Verse 2…"}
            readOnly={readOnly || !currentItem}
            rows={3}
            className="w-full text-xs text-foreground bg-background border border-border rounded-md px-3 py-2 resize-none outline-none placeholder:text-muted-foreground/40 focus:border-primary/50 transition-colors leading-relaxed"
          />
        </div>

        {/* Display routing — any projectable item (not section dividers) */}
        {currentItem && currentItem.itemType !== 'section' && (() => {
          const routing = currentItem.displayRouting ?? 'default'
          const options = [
            { value: 'default' as const, label: 'Default', title: 'Normal Main Projection and text-only Confidence Monitor' },
            { value: 'stage_only' as const, label: 'Stage Only', title: 'Main Projection blacked out; Confidence Monitor mirrors full content — for dance/performance items' },
            { value: 'both_screens' as const, label: 'Both Screens', title: 'Both outputs show full projection content' },
          ]
          return (
            <div className="px-4 py-3 border-b border-border">
              <div className="flex items-center gap-1.5 mb-2">
                <Monitor className="h-3 w-3 text-muted-foreground" />
                <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Display Routing</label>
              </div>
              <div className="flex rounded-lg overflow-hidden border border-border">
                {options.map(o => (
                  <button
                    key={o.value}
                    title={o.title}
                    disabled={readOnly}
                    onClick={() => onDisplayRoutingChange(o.value === 'default' ? null : o.value)}
                    className={`flex-1 py-1.5 px-1 text-[10px] font-semibold transition-colors disabled:opacity-40 ${
                      routing === o.value
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-background text-muted-foreground hover:bg-accent/40'
                    }`}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
              <p className="text-[10px] text-muted-foreground/70 mt-1.5 leading-relaxed">
                Applied automatically only while this item is live — the previous display setup is restored the moment you leave it.
              </p>
            </div>
          )
        })()}

        {/* Scale mode — image media only */}
        {currentItem?.itemType === 'media' && !/\.(mp4|webm|mov|mp3|wav|ogg|m4a|aac|flac)$/i.test(currentItem.mediaPath ?? '') && (() => {
          const scaleMode = (currentItem.imageScaleMode ?? 'contain') as 'cover' | 'contain' | 'stretch'
          const scaleModes = [
            { value: 'cover'   as const, label: 'Fill',    title: 'Fill screen (may crop)' },
            { value: 'contain' as const, label: 'Fit',     title: 'Show full image (may letterbox)' },
            { value: 'stretch' as const, label: 'Stretch', title: 'Stretch to fill (distorts)' },
          ]
          return (
            <div className="px-4 py-3 border-b border-border">
              <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block mb-2">Scale Mode</label>
              <div className="flex rounded-lg overflow-hidden border border-border">
                {scaleModes.map(m => (
                  <button
                    key={m.value}
                    title={m.title}
                    disabled={readOnly}
                    onClick={() => onScaleModeChange(m.value)}
                    className={`flex-1 py-1.5 text-[11px] font-semibold transition-colors disabled:opacity-40 ${
                      scaleMode === m.value
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-background text-muted-foreground hover:bg-accent/40'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
          )
        })()}

        {/* Media collection — items, reorder, auto-advance ─────────────── */}
        {currentItem?.itemType === 'media_collection' && (
          <MediaCollectionSettings item={currentItem} readOnly={readOnly} />
        )}

        {/* Slide preview */}
        {canCustomize && (
          <div className="px-4 py-3 border-b border-border">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Preview</span>
              <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
                <Eye className="h-3 w-3" /> Not broadcasting
              </span>
            </div>
            <div className="rounded-lg overflow-hidden border border-border bg-gray-950 relative" style={{ aspectRatio: "16/9", containerType: "inline-size" }}>
              {/* Background */}
              {bg && <img src={`${toFileUrl(bg)}`} className="absolute inset-0 w-full h-full object-cover" alt="" />}
              {bg && <div className="absolute inset-0" style={{ background: `rgba(0,0,0,${theme.overlayOpacity / 100})` }} />}

              {currentItem?.itemType === 'announcement' ? (() => {
                const annStyle = parseAnnouncementStyle(currentItem.itemStyle)
                const cards = annCards ?? []
                const visibleCards = cards.filter(c => c.heading)
                return visibleCards.length ? (
                  <div className="absolute inset-0 flex items-center justify-center p-3">
                    <AnnouncementCardsView
                      title={annPreviewTitle ?? ''}
                      cards={cards}
                      textColor={annStyle.textColor}
                      accentColor={annStyle.accentColor ?? '#fbbf24'}
                      fontSize={annStyle.fontSize}
                    />
                  </div>
                ) : (
                  <div className="absolute inset-0 flex items-center justify-center">
                    <p style={{ color: 'rgba(255,255,255,0.2)', fontStyle: 'italic', fontSize: '1.5cqw', textAlign: 'center' }}>No events yet</p>
                  </div>
                )
              })() : slide ? (
                currentItem?.itemType === "scripture" ? (() => {
                  const refPos = scriptureRefPosition ?? 'bottom-right'
                  const refEl = refPos !== 'hidden' ? (
                    <p className={`text-[9px] font-semibold tracking-wide shrink-0 pb-0.5 ${refPos === 'bottom-center' ? 'text-center' : refPos === 'top' ? 'text-left' : 'text-right'}`}
                      style={{ color: "rgba(255,255,255,0.65)", fontFamily: theme.fontFamily }}>
                      {slide.sectionLabel}
                    </p>
                  ) : null
                  return (
                    <div className="absolute inset-0 flex flex-col p-3">
                      {refPos === 'top' && refEl}
                      <div className="flex-1 flex items-center justify-center min-h-0">
                        <p className={`text-xs leading-relaxed whitespace-pre-wrap ${scriptureTextAlign === 'left' ? 'text-left' : 'text-center'}`}
                          style={{ color: theme.textColor, fontFamily: theme.fontFamily, fontWeight: Number(theme.fontWeight) || 600, textShadow: theme.textShadowOpacity > 0 ? `0 2px 4px rgba(0,0,0,${theme.textShadowOpacity / 100})` : "none" }}>
                          {slide.lines.join("\n")}
                        </p>
                      </div>
                      {refPos !== 'top' && refEl}
                    </div>
                  )
                })() : (
                  /* Song / other */
                  <div className={`absolute inset-0 flex p-4 ${
                    theme.textPosition === "top" ? "items-start" : theme.textPosition === "bottom" ? "items-end" : "items-center"
                  } justify-center`}>
                    <p className="text-xs leading-relaxed whitespace-pre-wrap"
                      style={{ color: theme.textColor, fontFamily: theme.fontFamily, fontWeight: Number(theme.fontWeight) || 600, textAlign: theme.textAlign, textShadow: theme.textShadowOpacity > 0 ? `0 2px 4px rgba(0,0,0,${theme.textShadowOpacity / 100})` : "none" }}>
                      {slide.lines.join("\n")}
                    </p>
                  </div>
                )
              ) : (
                <div className="absolute inset-0 flex items-center justify-center">
                  <p className="text-[10px] text-gray-600">No slide selected</p>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Background */}
        {canCustomize && (
          <div className="px-4 py-3 border-b border-border">
            <div className="flex items-center justify-between mb-2">
              <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Background</label>
              {isOverridden && <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-400">Overridden</span>}
            </div>
            <div
              onClick={() => !readOnly && setShowBgPicker(true)}
              className={`flex items-center gap-2.5 p-2 rounded-md bg-background/40 border border-border transition-colors ${readOnly ? "opacity-50" : "cursor-pointer hover:bg-accent/30"}`}
            >
              <div className="w-14 h-8 rounded overflow-hidden shrink-0 border border-border bg-black flex items-center justify-center">
                {bg ? (
                  bg.startsWith("color:") ? (
                    <div className="w-full h-full" style={{ background: bg.replace("color:", "") }} />
                  ) : (
                    <img src={`${toFileUrl(bg)}`} className="w-full h-full object-cover" alt="" />
                  )
                ) : (
                  <ImageIcon className="h-3.5 w-3.5 text-muted-foreground/40" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-medium truncate">
                  {bg ? (bg.split('/').pop() ?? 'Background') : 'No background'}
                </p>
                <p className={`text-[10px] ${bg ? (/\.(mp4|webm|mov)$/i.test(bg) ? 'text-green-400' : 'text-muted-foreground') : 'text-muted-foreground'}`}>
                  {bg ? (/\.(mp4|webm|mov)$/i.test(bg) ? 'Playing • Looped' : 'Static') : 'Click to set one'}
                </p>
              </div>
              {bg && (
                <button
                  onClick={e => { e.stopPropagation(); onBgChange(null); }}
                  disabled={readOnly}
                  className="shrink-0 text-muted-foreground hover:text-destructive transition-colors disabled:opacity-40"
                  title="Clear background"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {/* Pending save action bar */}
            {pendingBg && (
              <div className="mt-2 p-2.5 rounded-md bg-amber-500/10 border border-amber-500/20 flex flex-col gap-2">
                <p className="text-[10px] text-amber-400 font-medium">Background changed — where should it apply?</p>
                <div className="flex gap-1.5">
                  <button
                    onClick={onDiscardBg}
                    disabled={savingBg}
                    className="text-[10px] text-muted-foreground hover:text-foreground transition-colors disabled:opacity-40"
                  >
                    Discard
                  </button>
                  <div className="flex-1" />
                  {onSaveBgToService && (
                    <button
                      onClick={onSaveBgToService}
                      disabled={savingBg}
                      className="text-[10px] font-semibold px-2 py-1 rounded border border-border bg-background hover:bg-accent transition-colors disabled:opacity-40"
                    >
                      This service only
                    </button>
                  )}
                  {onSaveBgToSong && (
                    <button
                      onClick={onSaveBgToSong}
                      disabled={savingBg}
                      className="text-[10px] font-semibold px-2 py-1 rounded bg-primary text-primary-foreground hover:bg-primary/90 transition-colors disabled:opacity-40"
                    >
                      {savingBg ? "Saving…" : "Save to song"}
                    </button>
                  )}
                </div>
              </div>
            )}

            {showBgPicker && (
              <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={() => setShowBgPicker(false)}>
                <div className="bg-card border border-border rounded-xl shadow-2xl w-[420px] max-h-[80vh] flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
                  <div className="flex items-center justify-between p-4 border-b border-border shrink-0">
                    <span className="text-sm font-semibold">Background</span>
                    <button onClick={() => setShowBgPicker(false)} className="text-muted-foreground hover:text-foreground transition-colors">
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="overflow-y-auto p-4">
                    <BackgroundPickerPanel
                      currentBackground={bg}
                      previewLabel={currentItem?.title ?? ""}
                      onSelect={(path) => { onBgChange(path); setShowBgPicker(false); }}
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Theme Styling */}
        {canCustomize && (
          <div className={`px-4 py-3 ${readOnly ? "pointer-events-none opacity-50" : ""}`}>
            <div className="flex items-center justify-between mb-3">
              <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Theme Styling</label>
              {Object.keys(songStyleOverrides).length > 0 && (
                <span className="text-[9px] font-medium text-amber-500 uppercase tracking-wider">Song overrides active</span>
              )}
            </div>
            <div className="space-y-3">
              <div>
                <div className="flex items-center gap-1 mb-1.5">
                  <p className="text-[10px] text-muted-foreground">Font Size</p>
                  {songStyleOverrides.fontSize !== undefined && <span className="w-1.5 h-1.5 rounded-full bg-amber-500 inline-block" title="Song override" />}
                </div>
                <div className="flex items-center gap-2">
                  <input type="range" className="flex-1 h-1 accent-primary" min={24} max={96} step={2}
                    value={theme.fontSize} onChange={e => onThemeChange("fontSize", Number(e.target.value))} />
                  <span className="text-xs text-muted-foreground w-8 text-right">{theme.fontSize}px</span>
                </div>
              </div>
              <div>
                <div className="flex items-center gap-1 mb-1.5">
                  <p className="text-[10px] text-muted-foreground">Lines per Slide</p>
                  {songStyleOverrides.maxLinesPerSlide !== undefined && <span className="w-1.5 h-1.5 rounded-full bg-amber-500 inline-block" title="Song override" />}
                </div>
                <div className="flex gap-1.5">
                  {([1, 2, 3, 4] as const).map(n => (
                    <button key={n} onClick={() => onThemeChange("maxLinesPerSlide", n)}
                      className={`flex-1 h-8 rounded-md border text-xs font-medium transition-colors ${theme.maxLinesPerSlide === n ? "bg-primary/10 text-primary border-primary/30" : "border-input text-muted-foreground hover:text-foreground hover:bg-accent"}`}>
                      {n}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <div className="flex items-center gap-1 mb-1.5">
                  <p className="text-[10px] text-muted-foreground">Text Layout</p>
                  {songStyleOverrides.textAlign !== undefined && <span className="w-1.5 h-1.5 rounded-full bg-amber-500 inline-block" title="Song override" />}
                </div>
                <div className="flex gap-1.5">
                  {(["left", "center", "right"] as const).map(align => (
                    <button key={align} onClick={() => onThemeChange("textAlign", align)}
                      className={`flex-1 h-8 rounded-md border flex items-center justify-center text-sm transition-colors ${theme.textAlign === align ? "bg-primary/10 text-primary border-primary/30" : "border-input text-muted-foreground hover:text-foreground hover:bg-accent"}`}>
                      {align === "left" ? "⫷" : align === "center" ? "☰" : "⫸"}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <div className="flex items-center gap-1 mb-1.5">
                  <p className="text-[10px] text-muted-foreground">Position</p>
                  {songStyleOverrides.textPosition !== undefined && <span className="w-1.5 h-1.5 rounded-full bg-amber-500 inline-block" title="Song override" />}
                </div>
                <div className="flex gap-1.5">
                  {(["top", "middle", "bottom"] as const).map(pos => (
                    <button key={pos} onClick={() => onThemeChange("textPosition", pos)}
                      className={`flex-1 h-8 rounded-md border text-xs capitalize transition-colors ${theme.textPosition === pos ? "bg-primary/10 text-primary border-primary/30" : "border-input text-muted-foreground hover:text-foreground hover:bg-accent"}`}>
                      {pos}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <div className="flex items-center gap-1 mb-1.5">
                  <p className="text-[10px] text-muted-foreground">Font</p>
                  {songStyleOverrides.fontFamily !== undefined && <span className="w-1.5 h-1.5 rounded-full bg-amber-500 inline-block" title="Song override" />}
                </div>
                <select className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs"
                  value={theme.fontFamily} onChange={e => onThemeChange("fontFamily", e.target.value)}>
                  {FONT_OPTIONS.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
                </select>
              </div>
              <div>
                <div className="flex items-center gap-1 mb-1.5">
                  <p className="text-[10px] text-muted-foreground">Overlay Opacity</p>
                  {songStyleOverrides.overlayOpacity !== undefined && <span className="w-1.5 h-1.5 rounded-full bg-amber-500 inline-block" title="Song override" />}
                </div>
                <div className="flex items-center gap-2">
                  <input type="range" className="flex-1 h-1 accent-primary" min={0} max={100} step={5}
                    value={theme.overlayOpacity} onChange={e => onThemeChange("overlayOpacity", Number(e.target.value))} />
                  <span className="text-xs text-muted-foreground w-10 text-right">{theme.overlayOpacity}%</span>
                </div>
              </div>
              {Object.keys(songStyleOverrides).length > 0 && onThemeReset && (
                <button onClick={onThemeReset}
                  className="w-full h-8 rounded-md border border-amber-500/40 text-amber-500 text-xs font-medium hover:bg-amber-500/10 transition-colors">
                  Reset to global theme defaults
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

// ── Appearance Panel (Right Sidebar) ────────────────────────────────────────

const FONT_OPTIONS = [
  { value: "Inter, sans-serif", label: "Inter" },
  { value: "Montserrat, sans-serif", label: "Montserrat" },
  { value: "Georgia, serif", label: "Georgia" },
  { value: "Roboto, sans-serif", label: "Roboto" },
]

// ── SortableSectionHeader ─────────────────────────────────────────────────────

function SortableSectionHeader({
  id, title, colorIdx, isSelected, isPast, isEditing, editValue, duration,
  onEditChange, onConfirm, onCancel, onSelect, onDelete, onAddItem,
}: {
  id: number
  title: string
  colorIdx: number
  isSelected: boolean
  isPast: boolean
  isEditing: boolean
  editValue: string
  duration: number
  onEditChange: (v: string) => void
  onConfirm: () => void
  onCancel: () => void
  onSelect: () => void
  onDelete: () => void
  onAddItem: () => void
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id })
  const color = getSectionColor(colorIdx)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (isEditing) inputRef.current?.focus()
  }, [isEditing])

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.4 : 1 }}
      className="mt-3 first:mt-1"
    >
      {/* Section header row */}
      <div className={`group flex items-center gap-1 px-3 py-1.5 border-l-2 ${color.border} ${
        isSelected && !isEditing ? 'bg-white/5' : ''
      }`}>
        {!isPast && !isEditing && (
          <button
            {...attributes}
            {...listeners}
            className="flex-shrink-0 cursor-grab active:cursor-grabbing text-muted-foreground/30 hover:text-muted-foreground touch-none"
            tabIndex={-1}
          >
            <GripVertical className="h-3 w-3" />
          </button>
        )}

        {isEditing ? (
          /* ── Inline edit mode ── */
          <>
            <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${color.dot}`} />
            <input
              ref={inputRef}
              type="text"
              value={editValue}
              onChange={e => onEditChange(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') { e.preventDefault(); onConfirm() }
                if (e.key === 'Escape') { e.preventDefault(); onCancel() }
              }}
              placeholder="Section name…"
              className="flex-1 bg-transparent text-[11px] font-bold uppercase tracking-wider outline-none placeholder:text-muted-foreground/30 min-w-0"
            />
            <button
              onClick={onConfirm}
              title="Confirm"
              className="shrink-0 text-green-500 hover:text-green-400 transition-colors"
            >
              <Check className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={onCancel}
              title="Cancel"
              className="shrink-0 text-muted-foreground hover:text-destructive transition-colors"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </>
        ) : (
          /* ── Display mode ── */
          <>
            <button
              onClick={onSelect}
              className="flex items-center gap-2 flex-1 min-w-0 text-left"
            >
              <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${color.dot}`} />
              <span className={`text-[10px] font-bold uppercase tracking-wider truncate ${color.text}`}>
                {title || "Section"}
              </span>
            </button>
            {duration > 0 && (
              <span className="text-[10px] text-muted-foreground tabular-nums shrink-0 mr-1">
                {fmtTotal(duration)}
              </span>
            )}
            {!isPast && (
              <button
                onClick={(e) => { e.stopPropagation(); onDelete() }}
                className="shrink-0 opacity-0 group-hover:opacity-100 text-muted-foreground/50 hover:text-destructive transition-opacity"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </>
        )}
      </div>

      {/* "+ Add Item" button at the bottom of this section — only in display mode */}
      {!isEditing && !isPast && (
        <button
          onClick={onAddItem}
          className="w-full flex items-center gap-1 pl-7 pr-3 py-1 text-[10px] text-muted-foreground/50 hover:text-muted-foreground transition-colors"
        >
          <Plus className="h-3 w-3" /> Add Item
        </button>
      )}
    </div>
  )
}

// ── SortableLineupItem ────────────────────────────────────────────────────────

function SortableLineupItem({
  id, index, isSelected, indent, colorIdx,
  title, subtitle, isPast, onSelect, onDelete,
  expandable, isExpanded, onToggleExpand, children,
}: {
  id: number
  index: number
  isSelected: boolean
  indent?: boolean
  colorIdx?: number
  title: string
  subtitle: string
  isPast: boolean
  onSelect: () => void
  onDelete: () => void
  expandable?: boolean
  isExpanded?: boolean
  onToggleExpand?: () => void
  children?: React.ReactNode
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id })
  const color = colorIdx !== undefined && colorIdx >= 0 ? getSectionColor(colorIdx) : null

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.4 : 1,
        zIndex: isDragging ? 10 : undefined,
      }}
      className={`group rounded-md mb-0.5 transition-colors ${
        indent && color ? `ml-3 border-l-2 ${color.border} pl-0.5` : indent ? "ml-3 border-l-2 border-border/40 pl-0.5" : ""
      } ${
        isSelected ? "bg-primary/10 border border-primary/30" : "border border-transparent hover:bg-accent/50"
      }`}
    >
      <div className="w-full flex items-center gap-1 pr-2.5 text-left">
        {/* Drag handle */}
        {!isPast && (
          <button
            {...attributes}
            {...listeners}
            className="flex-shrink-0 pl-1.5 py-2 cursor-grab active:cursor-grabbing text-muted-foreground/40 hover:text-muted-foreground touch-none"
            tabIndex={-1}
          >
            <GripVertical className="h-3.5 w-3.5" />
          </button>
        )}
        {expandable && (
          <button
            onClick={e => { e.stopPropagation(); onToggleExpand?.() }}
            title={isExpanded ? "Collapse" : "Expand"}
            className="shrink-0 p-1 text-muted-foreground/50 hover:text-foreground transition-colors"
          >
            <ChevronRight className={`h-3 w-3 transition-transform ${isExpanded ? "rotate-90" : ""}`} />
          </button>
        )}
        <button
          onClick={onSelect}
          className="flex items-center gap-2 py-[var(--row-py-sm)] text-left flex-1 min-w-0"
          style={{ paddingLeft: isPast ? "10px" : undefined }}
        >
          <span className={`text-[10px] font-mono w-4 shrink-0 ${
            isSelected ? "text-primary" : "text-muted-foreground"
          }`}>
            {index + 1}
          </span>
          <div className="min-w-0 flex-1">
            <p className={`text-xs font-medium truncate ${
              isSelected ? "text-primary" : "text-foreground"
            }`}>
              {title}
            </p>
            <p className="text-[10px] text-muted-foreground truncate mt-0.5">{subtitle}</p>
          </div>
        </button>
        {/* Delete — visible on hover or when selected */}
        {!isPast && (
          <button
            onClick={(e) => { e.stopPropagation(); onDelete() }}
            title="Remove"
            className="flex-shrink-0 opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-destructive transition-opacity"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {expandable && isExpanded && children}
    </div>
  )
}

// ── EditServiceModal ──────────────────────────────────────────────────────────

function EditServiceModal({
  label: initialLabel, date: initialDate, onClose, onSave,
}: {
  label: string
  date: string
  onClose: () => void
  onSave: (label: string, date: string) => Promise<void>
}) {
  const [label, setLabel] = useState(initialLabel)
  const [date, setDate] = useState(initialDate)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  const save = async () => {
    if (!label.trim()) { setError("Service name is required"); return }
    if (!date) { setError("Date is required"); return }
    setSaving(true)
    try {
      await onSave(label.trim(), date)
    } catch (e: any) {
      setError(e?.message?.includes("UNIQUE") ? "A service already exists for this date." : "Failed to save.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent hideClose className="p-0 gap-0 overflow-hidden rounded-xl border border-border shadow-xl" style={{ width: 420, maxWidth: "95vw" }}>
        <div className="flex flex-col bg-background text-foreground">
          <div className="px-6 pt-5 pb-1">
            <DialogTitle className="text-lg font-bold">Edit service</DialogTitle>
            <p className="text-sm text-muted-foreground mt-1">Update the name or date for this service.</p>
          </div>

          <div className="px-6 py-5 flex flex-col gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">Service name</label>
              <Input
                autoFocus
                value={label}
                onChange={(e) => { setLabel(e.target.value); setError("") }}
                onKeyDown={(e) => e.key === "Enter" && save()}
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">Date</label>
              <div className="relative">
                <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
                <Input
                  type="date"
                  className="pl-9"
                  value={date}
                  onChange={(e) => { setDate(e.target.value); setError("") }}
                />
              </div>
            </div>
            {error && <p className="text-xs text-destructive">{error}</p>}
          </div>

          <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-border">
            <Button variant="outline" size="sm" onClick={onClose}>Cancel</Button>
            <Button size="sm" disabled={saving} onClick={save} className="gap-1.5">
              <Pencil className="h-3.5 w-3.5" />
              {saving ? "Saving…" : "Save changes"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
