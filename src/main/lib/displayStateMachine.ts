// Pure precedence/snapshot logic for Stage Presentation Mode — no Electron
// imports, so it's directly unit-testable. The Electron-aware wrapper
// (displayState.ts) owns one instance of this and does IPC/SSE broadcasting
// after each mutation.
//
// ── Precedence model ─────────────────────────────────────────────────────────
// Two independent snapshot slots, each with one clear purpose:
//   - `manualSnapshot`  — set only by activateStagePresentation(); popped only
//     by restoreDisplays(). This is the "undo my last Stage Presentation click"
//     pair the spec names together, and nothing else touches it.
//   - `pendingAutoSnapshot` — set when an item with a routing preset goes live;
//     popped automatically when that same item stops being live. ANY manual
//     action (setConfidenceMode/setMainBlackout/activateStagePresentation/
//     restoreDisplays) discards it immediately *without* restoring — the
//     operator's manual choice always wins and is never silently reverted
//     later by that item's auto-routing cleanup.
import type { ConfidenceMode, DisplayRoutingPreset, DisplayState } from '../../../shared/types'

interface InternalState {
  mainBlackout: boolean
  confidenceMode: ConfidenceMode
}

const DEFAULT_STATE: InternalState = { mainBlackout: false, confidenceMode: 'confidence' }

const PRESETS: Record<'stage_only' | 'both_screens', InternalState> = {
  stage_only:   { mainBlackout: true,  confidenceMode: 'mirror' },
  both_screens: { mainBlackout: false, confidenceMode: 'mirror' },
}

export class DisplayStateMachine {
  private current: InternalState = { ...DEFAULT_STATE }
  private manualSnapshot: InternalState | null = null
  private pendingAutoSnapshot: { state: InternalState; lineupItemId: number; preset: DisplayRoutingPreset } | null = null
  private lastLiveLineupItemId: number | null = null

  getState(): DisplayState {
    return {
      mainBlackout: this.current.mainBlackout,
      confidenceMode: this.current.confidenceMode,
      stagePresentationActive: this.current.mainBlackout && this.current.confidenceMode === 'mirror',
      autoRouting: this.pendingAutoSnapshot
        ? { lineupItemId: this.pendingAutoSnapshot.lineupItemId, preset: this.pendingAutoSnapshot.preset }
        : null,
      canRestore: this.manualSnapshot !== null,
    }
  }

  setConfidenceMode(mode: ConfidenceMode): DisplayState {
    this.pendingAutoSnapshot = null
    this.current = { ...this.current, confidenceMode: mode }
    return this.getState()
  }

  setMainBlackout(blackout: boolean): DisplayState {
    this.pendingAutoSnapshot = null
    this.current = { ...this.current, mainBlackout: blackout }
    return this.getState()
  }

  activateStagePresentation(): DisplayState {
    this.manualSnapshot = { ...this.current }
    this.pendingAutoSnapshot = null
    this.current = { ...PRESETS.stage_only }
    return this.getState()
  }

  restoreDisplays(): DisplayState {
    const target = this.manualSnapshot ?? this.pendingAutoSnapshot?.state ?? { ...DEFAULT_STATE }
    this.manualSnapshot = null
    this.pendingAutoSnapshot = null
    this.current = { ...target }
    return this.getState()
  }

  reset(): DisplayState {
    this.manualSnapshot = null
    this.pendingAutoSnapshot = null
    this.lastLiveLineupItemId = null
    this.current = { ...DEFAULT_STATE }
    return this.getState()
  }

  // Called from the single choke point where a slide actually goes live,
  // regardless of whether the desktop Presenter or the PWA Controller
  // triggered it. A no-op if the live item hasn't actually changed (e.g.
  // advancing between slides within the same still-live item).
  onItemWentLive(lineupItemId: number, routing: DisplayRoutingPreset | null | undefined): DisplayState {
    if (lineupItemId === this.lastLiveLineupItemId) return this.getState()
    const previousItemId = this.lastLiveLineupItemId
    this.lastLiveLineupItemId = lineupItemId

    // Leaving: restore the pre-routing snapshot only if this routing session
    // (for the item we're leaving) is still the one holding responsibility.
    if (this.pendingAutoSnapshot && this.pendingAutoSnapshot.lineupItemId === previousItemId) {
      const snap = this.pendingAutoSnapshot
      this.pendingAutoSnapshot = null
      this.current = { ...snap.state }
    }

    // Entering: apply this item's preset, if it has one.
    const preset = routing === 'stage_only' || routing === 'both_screens' ? routing : null
    if (preset) {
      this.pendingAutoSnapshot = { state: { ...this.current }, lineupItemId, preset }
      this.current = { ...PRESETS[preset] }
    }

    return this.getState()
  }
}
