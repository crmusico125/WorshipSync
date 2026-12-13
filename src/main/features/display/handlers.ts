import { ipcMain } from 'electron'
import type { ConfidenceMode } from '../../../../shared/types'
import {
  getDisplayState,
  setConfidenceMode,
  setMainBlackout,
  activateStagePresentation,
  restoreDisplays,
} from '../../lib/displayState'

export function registerDisplayHandlers(): void {
  ipcMain.handle('display:getState', () => getDisplayState())
  ipcMain.handle('display:setConfidenceMode', (_e, mode: ConfidenceMode) => setConfidenceMode(mode))
  ipcMain.handle('display:setMainBlackout', (_e, blackout: boolean) => setMainBlackout(blackout))
  ipcMain.handle('display:activateStagePresentation', () => activateStagePresentation())
  ipcMain.handle('display:restoreDisplays', () => restoreDisplays())
}
