// Electron-aware wrapper around DisplayStateMachine — owns the single
// authoritative instance and pushes every mutation out to all consumers:
// the Main Projection window (mainBlackout only), the Confidence Monitor
// window (confidenceMode only), the desktop Presenter (full state, via IPC),
// and every connected PWA Controller / Stage Display client (via SSE).
import type { ConfidenceMode, DisplayRoutingPreset, DisplayState } from '../../../shared/types'
import { DisplayStateMachine } from './displayStateMachine'
import { windows, stage } from './state'
import { broadcastAll } from './broadcast'

const machine = new DisplayStateMachine()

function broadcast(state: DisplayState): DisplayState {
  if (windows.projection && !windows.projection.isDestroyed()) {
    windows.projection.webContents.send('display:mainBlackoutChanged', state.mainBlackout)
  }
  if (windows.confidence && !windows.confidence.isDestroyed()) {
    windows.confidence.webContents.send('display:confidenceModeChanged', state.confidenceMode)
  }
  if (windows.control && !windows.control.isDestroyed()) {
    windows.control.webContents.send('display:stateChanged', state)
  }
  broadcastAll({ type: 'displayState', ...state })
  return state
}

export function getDisplayState(): DisplayState {
  return machine.getState()
}

export function setConfidenceMode(mode: ConfidenceMode): DisplayState {
  return broadcast(machine.setConfidenceMode(mode))
}

export function setMainBlackout(blackout: boolean): DisplayState {
  return broadcast(machine.setMainBlackout(blackout))
}

export function activateStagePresentation(): DisplayState {
  return broadcast(machine.activateStagePresentation())
}

export function restoreDisplays(): DisplayState {
  return broadcast(machine.restoreDisplays())
}

// Called when the live show fully ends (projection window closes for real,
// not a display-move round-trip) so the next service always starts clean.
export function resetDisplayState(): DisplayState {
  return broadcast(machine.reset())
}

// The single choke point for "an item went live" — called identically from
// the desktop-originated path (slide/handlers.ts's slide:show) and the
// PWA-originated path (stage-display/server.ts's projectSlide), so automatic
// display routing applies no matter which interface triggered it. Looks the
// item's routing preset up from stage.lineup — the same per-item data both
// of those call sites already keep in sync via pwa:syncLineup.
export function onItemWentLive(lineupItemId: number): DisplayState {
  const item = stage.lineup.find(i => i.id === lineupItemId)
  const routing = (item as { displayRouting?: DisplayRoutingPreset | null } | undefined)?.displayRouting ?? null
  return broadcast(machine.onItemWentLive(lineupItemId, routing))
}
