import type { Song, Section, SlidePayload, SongWithSections, DisplayState, ConfidenceMode, DisplayRoutingPreset } from '../../../shared/types'

interface ServiceDate {
  id: number
  date: string
  label: string
  status: 'empty' | 'in-progress' | 'ready'
  notes: string | null
  syncUuid: string | null
  createdAt: string
  updatedAt: string
}

interface LineupItemWithSong {
  id: number
  serviceDateId: number
  songId: number | null
  itemType: 'song' | 'countdown' | 'scripture' | 'media' | 'media_collection' | 'announcement' | 'note' | 'section' | 'bible' | 'music_player' | 'custom_text'
  orderIndex: number
  selectedSections: string
  overrideThemeId: number | null
  overrideBackgroundPath: string | null
  notes: string | null
  title: string | null
  scriptureRef: string | null
  mediaPath: string | null
  sectionOrder: string | null
  itemStyle: string | null
  imageScaleMode: 'cover' | 'contain' | 'stretch' | null
  mediaCollection: string | null
  musicPlayerDir: string | null
  customText: string | null
  displayRouting: DisplayRoutingPreset | null
  song: SongWithSections | null
}
interface Theme {
  id: number
  name: string
  type: 'global' | 'seasonal' | 'per-song'
  isDefault: boolean
  seasonStart: string | null
  seasonEnd: string | null
  settings: string
  createdAt: string
}

interface ThemeSettings {
  fontFamily: string
  fontSize: number
  fontWeight: string
  textColor: string
  textAlign: 'left' | 'center' | 'right'
  textPosition: 'top' | 'middle' | 'bottom'
  overlayOpacity: number
  textShadowOpacity: number
  maxLinesPerSlide: number
}

interface SongWithUsage extends Song {
  usageCount: number
  lastUsedDate: string | null
  lastUsedLabel: string | null
}

interface SyncStatus {
  workspaceFolder: string | null
  packageCount: number
  diskUsageBytes: number
  lastPublishAt: string | null
  lastImportAt: string | null
}

interface PackageManifest {
  packageId: string
  version: number
  packageFormatVersion: number
  schemaVersion: number
  minAppVersion: string
  title: string
  serviceDate: string
  publishedAt: string
  publishedByDeviceId: string
  publishedByDeviceName: string
  counts: { songs: number; scriptures: number; images: number; audio: number; video: number }
  totalSizeBytes: number
  serviceJsonChecksum: string
  assetChecksums: Record<string, string>
  hasUnpackagedMusicPlayer: boolean
}

interface PublishPreview {
  serviceDateId: number
  title: string
  counts: PackageManifest['counts']
  totalSizeBytes: number
  hasMusicPlayerItem: boolean
  nextVersion: number
}

interface AvailablePackage {
  filename: string
  manifest: PackageManifest
  localState: 'new' | 'update-available' | 'already-imported'
  localVersion: number | null
}

interface SyncVerifyResult {
  ok: boolean
  reason?: 'corrupted' | 'incompatible' | 'invalid'
  detail?: string
  expected?: string
  actual?: string
  manifest?: PackageManifest
}

interface SyncImportResult {
  ok: boolean
  error?: string
  serviceDateId?: number
  created?: boolean
}

interface SyncPublishResult {
  ok: boolean
  error?: string
  filename?: string
  manifest?: PackageManifest
}

interface SyncHistoryEntry {
  type: 'publish' | 'import'
  syncUuid: string
  version: number
  title: string
  at: string
  deviceId: string
  deviceName: string
}

interface TodayServiceResult {
  service: ServiceDate
  daysAway: number
}

interface UpdateInfoSummary {
  version: string
  releaseNotes: string | null
  releaseDate?: string
  releaseUrl?: string
}

interface DownloadProgressInfo {
  percent: number
  bytesPerSecond: number
  transferred: number
  total: number
}

type UpdaterEventPayload =
  | { type: 'checking-for-update'; lastCheckedAt: string }
  | { type: 'update-available'; info: UpdateInfoSummary }
  | { type: 'update-available-manual'; info: UpdateInfoSummary }
  | { type: 'update-not-available'; currentVersion: string }
  | { type: 'download-progress'; progress: DownloadProgressInfo }
  | { type: 'update-downloaded'; info: UpdateInfoSummary }
  | { type: 'error'; message: string }

type UpdaterSubtlePayload =
  | { type: 'update-available-background'; version: string }
  | { type: 'update-available-manual-background'; version: string }
  | { type: 'update-ready-background'; version: string }

interface UpdaterState {
  status: 'idle' | 'checking' | 'available' | 'manual' | 'downloading' | 'downloaded' | 'not-available' | 'error'
  currentVersion: string
  latestVersion: string | null
  releaseNotes: string | null
  releaseUrl: string | null
  progress: DownloadProgressInfo | null
  errorMessage: string | null
  lastCheckedAt: string | null
}

type ZoomLevel = 75 | 90 | 100 | 110 | 125 | 150
type Density = 'comfortable' | 'compact'

interface UiPrefsState {
  zoomPercent: ZoomLevel
  density: Density
}

type UiPrefsEvent =
  | { type: 'zoom-changed'; zoomPercent: ZoomLevel }
  | { type: 'density-changed'; density: Density }

declare global {
  interface Window {
    worshipsync: {
      slide: {
        show: (payload: SlidePayload) => void
        blank: (isBlank: boolean, position?: { lineupItemId: number; slideIndex: number }) => void
        logo: (show: boolean) => void
        countdown: (data: { targetTime: string; running: boolean; firstUp?: { title: string; artist?: string; sectionLabel: string } }) => void
        videoControl: (action: 'play' | 'pause' | 'stop') => void
        requestVideoPlayGesture: () => void
        videoSeek: (time: number) => void
        videoLoop: (loop: boolean) => void
        stageNext: (data: { nextLines: string[]; nextSectionLabel: string; nextItemType?: string }) => void
        confidenceHint: (payload: import('../../../../../shared/types').SlidePayload) => void
        onStageNext: (cb: (data: { nextLines: string[]; nextSectionLabel: string; nextItemType?: string }) => void) => () => void
        onShow: (cb: (payload: SlidePayload) => void) => () => void
        onBlank: (cb: (isBlank: boolean) => void) => () => void
        onLogo: (cb: (show: boolean) => void) => () => void
        onCountdown: (cb: (data: { targetTime: string; running: boolean; firstUp?: { title: string; artist?: string; sectionLabel: string } }) => void) => () => void
        onVideoControl: (cb: (action: 'play' | 'pause' | 'stop') => void) => () => void
        onVideoSeek: (cb: (time: number) => void) => () => void
        onVideoLoop: (cb: (loop: boolean) => void) => () => void
        reportVideoProgress: (data: { currentTime: number; duration: number; isPlaying: boolean; ended?: boolean; lineupItemId?: number }) => void
        onVideoProgress: (cb: (data: { currentTime: number; duration: number; isPlaying: boolean; ended?: boolean; lineupItemId?: number }) => void) => () => void
        onAudioState: (cb: (state: { isPlaying: boolean; currentTime: number; duration: number; lineupItemId: number; trackName?: string } | null) => void) => () => void
        onVideoState: (cb: (state: { isPlaying: boolean; currentTime: number; duration: number; lineupItemId: number } | null) => void) => () => void
      }
      window: {
        getDisplayCount: () => Promise<number>
        getDisplays: () => Promise<
          { id: number; label: string; width: number; height: number; isPrimary: boolean }[]
        >
        openProjection: (displayId?: number) => void
        moveProjection: (displayId: number) => void
        closeProjection: () => void
        onProjectionReady: (cb: () => void) => () => void
        onProjectionClosed: (cb: () => void) => () => void
        onDisplaysChanged: (cb: (displays: { id: number; label: string; width: number; height: number; isPrimary: boolean }[]) => void) => () => void
      }
      projection: {
        ready: () => void
      }
      songs: {
        getAll:         () => Promise<Song[]>
        search:         (q: string) => Promise<Song[]>
        getById:        (id: number) => Promise<SongWithSections | null>
        create:         (data: unknown) => Promise<Song>
        update:         (id: number, data: unknown) => Promise<Song>
        delete:         (id: number) => Promise<boolean>
        upsertSections: (songId: number, sections: unknown[]) => Promise<Section[]>
      }
      services: {
        getAll:           () => Promise<ServiceDate[]>
        getAllWithCounts:  () => Promise<(ServiceDate & { itemCount: number })[]>
        getRecent:        () => Promise<ServiceDate[]>
        search:           (q: string) => Promise<ServiceDate[]>
        getByDate:        (date: string) => Promise<ServiceDate | null>
        create:           (data: unknown) => Promise<ServiceDate>
        update:           (id: number, data: { label?: string; date?: string }) => Promise<ServiceDate>
        updateStatus:     (id: number, status: string) => Promise<ServiceDate>
        delete:           (id: number) => Promise<boolean>
      }
      lineup: {
        getForService:  (serviceDateId: number) => Promise<LineupItemWithSong[]>
        addSong:        (serviceDateId: number, songId: number) => Promise<unknown>
        addCountdown:   (serviceDateId: number) => Promise<unknown>
        addBible:       (serviceDateId: number) => Promise<unknown>
        addScripture:   (serviceDateId: number, data: { title: string; scriptureRef: string }) => Promise<unknown>
        addMedia:       (serviceDateId: number, data: { title: string; mediaPath: string; imageScaleMode?: 'cover' | 'contain' | 'stretch' }) => Promise<unknown>
        removeSong:     (lineupItemId: number) => Promise<boolean>
        reorder:        (serviceDateId: number, ids: number[]) => Promise<boolean>
        toggleSection:  (lineupItemId: number, sectionId: number, included: boolean) => Promise<number[]>
        setSections:    (lineupItemId: number, sectionIds: number[]) => Promise<number[]>
        setNotes:       (lineupItemId: number, notes: string) => Promise<boolean>
        setOverrideBg:      (lineupItemId: number, path: string | null) => Promise<boolean>
        setSectionOrder:    (lineupItemId: number, sectionIds: number[]) => Promise<boolean>
        addAnnouncement:    (serviceDateId: number, data: { title: string; content: string }) => Promise<unknown>
        addSection:         (serviceDateId: number, data: { title: string }) => Promise<unknown>
        addCustomText:      (serviceDateId: number, data: { title: string; customText: string }) => Promise<unknown>
        updateCustomText:   (lineupItemId: number, data: { title?: string; customText?: string }) => Promise<boolean>
        updateAnnouncement: (lineupItemId: number, data: { title?: string; content?: string }) => Promise<boolean>
        updateScripture:    (lineupItemId: number, data: { title?: string; scriptureRef?: string }) => Promise<boolean>
        setItemStyle:       (lineupItemId: number, style: string) => Promise<boolean>
        setImageScaleMode:  (lineupItemId: number, mode: 'cover' | 'contain' | 'stretch') => Promise<boolean>
        addMediaCollection: (serviceDateId: number, data: { title: string; items: string[] }) => Promise<unknown>
        setMediaCollectionConfig: (lineupItemId: number, patch: { items?: string[]; autoAdvance?: boolean; intervalSeconds?: number; loop?: boolean }) => Promise<unknown>
        addMusicPlayer:     (serviceDateId: number) => Promise<unknown>
        setMusicPlayerDir:  (lineupItemId: number, dirPath: string | null) => Promise<boolean>
        setDisplayRouting:  (lineupItemId: number, routing: DisplayRoutingPreset | null) => Promise<boolean>
      }
      music: {
        pickDirectory: () => Promise<string | null>
        scanDirectory: (dirPath: string) => Promise<{ path: string; filename: string }[]>
      }
      themes: {
        getAll:     () => Promise<Theme[]>
        getDefault: () => Promise<Theme | null>
        create:     (data: unknown) => Promise<Theme>
        update:     (id: number, data: unknown) => Promise<Theme>
        delete:     (id: number) => Promise<boolean>
      }
      analytics: {
        getSongUsage:      () => Promise<SongWithUsage[]>
        getServiceHistory: () => Promise<ServiceDate[]>
        recordUsage:       (songId: number, serviceDateId: number) => Promise<unknown>
      }
      backgrounds: {
        getDir:        () => Promise<string>
        pickImage:     () => Promise<string | null>
        pickImages:    () => Promise<string[]>
        setBackground: (songId: number, path: string | null) => Promise<Song>
        listImages: () => Promise<string[]>
        getUsageCount: (imagePath: string) => Promise<number>
        getUsingSongs: (imagePath: string) => Promise<{ id: number; title: string; artist: string }[]>
        getUsingServices: (imagePath: string) => Promise<{ id: number; date: string; label: string }[]>
        deleteImage:   (imagePath: string) => Promise<boolean>
      }
      appState: {
        get:             () => Promise<Record<string, any>>
        set:             (data: Record<string, any>) => Promise<boolean>
        getTodayService: () => Promise<TodayServiceResult | null>
        getBibleApiKey:  () => Promise<string | null>
      }
      stageDisplay: {
        start:     (port?: number) => Promise<{ ok: boolean; url: string; port: number }>
        stop:      ()              => Promise<boolean>
        getStatus: ()              => Promise<{
          running: boolean
          url: string
          mdnsUrl: string
          port: number
          clients: number
          localIP: string
          allIPs: { label: string; ip: string; url: string }[]
          stageClients: number
          pwaClients: number
          clientList: { ip: string; device: string; connectedAt: number; connectedForSeconds: number; type: 'stage' | 'pwa' }[]
        }>
        sessionStart: () => Promise<{ ok: boolean; url: string; port: number }>
        sessionEnd:   () => Promise<boolean>
      }
      confidence: {
        open:     (displayId?: number) => void
        move:     (displayId: number)  => void
        close:    ()                   => void
        isOpen:   ()                   => Promise<boolean>
        ready:    ()                   => void
        onClosed: (cb: () => void)     => () => void
        onOpened: (cb: () => void)     => () => void
      }
      display: {
        getState: () => Promise<DisplayState>
        setConfidenceMode: (mode: ConfidenceMode) => Promise<DisplayState>
        setMainBlackout: (blackout: boolean) => Promise<DisplayState>
        activateStagePresentation: () => Promise<DisplayState>
        restoreDisplays: () => Promise<DisplayState>
        onStateChanged: (cb: (state: DisplayState) => void) => () => void
        onMainBlackoutChanged: (cb: (blackout: boolean) => void) => () => void
        onConfidenceModeChanged: (cb: (mode: ConfidenceMode) => void) => () => void
      }
      sync: {
        getStatus:               () => Promise<SyncStatus>
        chooseWorkspaceFolder:   () => Promise<string | null>
        openWorkspaceFolder:     () => Promise<void>
        listPublishableServices: () => Promise<ServiceDate[]>
        previewPublish:          (serviceDateId: number) => Promise<PublishPreview>
        publishService:          (serviceDateId: number) => Promise<SyncPublishResult>
        checkWorkspace:          () => Promise<AvailablePackage[]>
        verifyPackage:           (filename: string) => Promise<SyncVerifyResult>
        importPackage:           (filename: string) => Promise<SyncImportResult>
        deletePackage:           (filename: string) => Promise<{ ok: boolean; error?: string }>
        getHistory:              () => Promise<SyncHistoryEntry[]>
      }
      updater: {
        checkForUpdates: () => Promise<boolean>
        downloadUpdate:  () => Promise<boolean>
        installUpdate:   () => Promise<boolean>
        openReleasePage: () => Promise<boolean>
        getState:        () => Promise<UpdaterState>
        onEvent:  (cb: (payload: UpdaterEventPayload) => void) => () => void
        onSubtle: (cb: (payload: UpdaterSubtlePayload) => void) => () => void
      }
      uiPrefs: {
        getState:   () => Promise<UiPrefsState>
        setZoom:    (percent: number) => Promise<boolean>
        zoomIn:     () => Promise<boolean>
        zoomOut:    () => Promise<boolean>
        resetZoom:  () => Promise<boolean>
        setDensity: (density: Density) => Promise<boolean>
        onEvent: (cb: (payload: UiPrefsEvent) => void) => () => void
      }
      pwa: {
        syncLineup: (items: PwaLineupItem[], currentIdx: number, serviceDate: string | null, serviceTime: string | null) => void
        onStateUpdate: (cb: (update: PwaStateUpdate) => void) => () => void
        onAudioCmd: (cb: (data: { action: string; lineupItemId: number; trackName?: string }) => void) => () => void
        broadcastAudioState: (state: { isPlaying: boolean; currentTime: number; duration: number; lineupItemId: number; trackName?: string } | null) => void
        onVideoCmd: (cb: (data: { action: string; lineupItemId: number }) => void) => () => void
        broadcastVideoState: (state: { isPlaying: boolean; currentTime: number; duration: number; lineupItemId: number } | null) => void
        onCountdownCmd: (cb: (action: string) => void) => () => void
        onProjectScripture: (cb: (data: { text: string; reference: string; translationLabel: string }) => void) => () => void
        onBibleBrowserCmd: (cb: (data:
          | { action: 'search'; query: string; translationId: string }
          | { action: 'project'; verse: number; translationId?: string }
          | { action: 'read-chapter' }
          | { action: 'compare'; translationId: string; compareAction: 'add' | 'remove'; label?: string }
        ) => void) => () => void
        broadcastBibleBrowserState: (state: {
          lineupItemId: number | null
          query: string
          translationId: string
          translationLabel: string
          verses: { book_name: string; chapter: number; verse: number; text: string }[]
          projectedRef: string | null
          projectedTranslationId: string | null
          highlightedVerseNums: number[]
          compareIds: string[]
          compareResults: Record<string, { translationLabel: string; verses: { book_name: string; chapter: number; verse: number; text: string }[] } | null>
          compareLoading: string[]
          recentScriptures: { query: string; translationId: string; translationLabel: string; reference: string }[]
          loading: boolean
          error: string | null
        } | null) => void
      }
    }
  }
}

interface PwaLineupItem {
  id: number
  itemType: string
  title: string
  slides: Array<{ idx: number; sectionLabel: string; sectionType: string; lines: string[] }>
  mediaPath?: string | null
  backgroundPath?: string | null
  theme?: Record<string, unknown> | null
  imageScaleMode?: string | null
  mediaSubtype?: 'image' | 'audio' | 'video' | null
  musicPlayerTracks?: string[]
  displayRouting?: DisplayRoutingPreset | null
}

type PwaStateUpdate =
  | { type: 'slide'; lineupIdx: number; slideIdx: number }
  | { type: 'blank'; isBlank: boolean }
  | { type: 'logo'; isLogo: boolean }

export {}