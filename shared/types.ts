export type AppScreen =
  | "overview"
  | "planner"
  | "service"
  | "library"
  | "media"
  | "themes"
  | "analytics"
  | "settings"
  | "bible"

export interface Song {
  id: number
  title: string
  artist: string
  key: string | null
  tempo: string | null
  ccliNumber: string | null
  copyright: string | null
  backgroundPath: string | null
  themeId: number | null
  styleOverrides: string | null
  tags: string
  createdAt: string
  updatedAt: string
}

export interface Section {
  id: number
  songId: number
  type: string
  label: string
  lyrics: string
  orderIndex: number
}

export interface SongWithSections extends Song {
  sections: Section[]
}

export interface AnnouncementCard {
  id: string
  heading: string
  day?: string
  time?: string
  location?: string
  description?: string
}

// ── Stage Presentation Mode / display routing ──────────────────────────────────

export type ConfidenceMode = 'confidence' | 'mirror' | 'blackout'

export type DisplayRoutingPreset = 'default' | 'stage_only' | 'both_screens'

export interface DisplayState {
  // Independent, output-level override — forces Main Projection to a solid
  // black screen without touching whatever slide/blank/logo/countdown state
  // is actually live underneath, and without affecting the Confidence
  // Monitor's Mirror mode (which keeps showing the real content).
  mainBlackout: boolean
  confidenceMode: ConfidenceMode
  // True exactly when mainBlackout && confidenceMode === 'mirror' — the
  // one-click "Stage Presentation Mode" combination. Derived, but included in
  // every broadcast so clients can highlight the single button without
  // re-deriving the rule themselves.
  stagePresentationActive: boolean
  // Set only while an item with a non-default display routing preset is the
  // live item and no manual override has superseded it — lets clients show
  // "Auto: Stage Only" style badges without re-implementing the precedence
  // rules themselves.
  autoRouting: { lineupItemId: number; preset: DisplayRoutingPreset } | null
  // Whether a manual snapshot exists for "Restore Displays" to pop back to.
  canRestore: boolean
}

export interface SlidePayload {
  lines: string[]
  songTitle: string
  sectionLabel: string
  sectionType?: string
  itemType?: string
  artist?: string
  slideIndex?: number
  totalSlides?: number
  lineupItemId?: number
  backgroundPath?: string | null
  nextLines?: string[]
  nextSectionLabel?: string
  announcementCards?: AnnouncementCard[]
  theme?: {
    fontFamily: string
    fontSize: number
    fontWeight: string
    textColor: string
    textAlign: 'left' | 'center' | 'right'
    textPosition: 'top' | 'middle' | 'bottom'
    overlayOpacity: number
    textShadowOpacity: number
    maxLinesPerSlide: number
    backgroundScaleMode?: 'cover' | 'contain' | 'stretch'
    accentColor?: string
    scriptureRefPosition?: 'top' | 'bottom-right' | 'bottom-center' | 'hidden'
  }
}
