import { ipcMain } from 'electron'
import { windows, stage } from '../../lib/state'
import { broadcastAll, broadcastPwa } from '../../lib/broadcast'
import { onItemWentLive } from '../../lib/displayState'

function nextLinesFromLineup(
  lineupIdx: number,
  slideIndex: number | undefined,
): { nextLines: string[]; nextSectionLabel: string; nextItemType: string } | null {
  const item = stage.lineup[lineupIdx]
  if (!item) return null

  const curPos = slideIndex !== undefined
    ? item.slides.findIndex(s => s.idx === slideIndex)
    : -1

  const nextInItem = curPos >= 0 ? item.slides[curPos + 1] : undefined
  if (nextInItem) {
    return { nextLines: nextInItem.lines, nextSectionLabel: nextInItem.sectionLabel ?? '', nextItemType: item.itemType }
  }

  for (let k = lineupIdx + 1; k < stage.lineup.length; k++) {
    const ni = stage.lineup[k]
    if (ni.slides.length > 0) {
      return { nextLines: ni.slides[0].lines, nextSectionLabel: `${ni.title} — ${ni.slides[0].sectionLabel ?? ''}`, nextItemType: ni.itemType }
    }
  }
  return null
}

export function registerSlideHandlers(): void {
  ipcMain.on('slide:show', (_event, payload) => {
    if (windows.projection && !windows.projection.isDestroyed()) {
      windows.projection.webContents.send('slide:show', payload)
    }

    // Derive lineup context first so nextLinesFromLineup uses the updated index.
    // Ad-hoc content (e.g. a one-off Bible Browser verse projection) has no real
    // lineup position — lineupItemId is -1 or omitted. Only update
    // stage.currentLineupIdx when it resolves to a real item; leaving it as-is
    // otherwise means an ad-hoc projection doesn't masquerade as "now showing
    // whatever the lineup index used to point at" for the next()/broadcast below.
    const lineupItemId = (payload as any).lineupItemId as number | undefined
    const slideIndex   = (payload as any).slideIndex   as number | undefined
    const resolvedLineupIdx = lineupItemId !== undefined
      ? stage.lineup.findIndex(i => i.id === lineupItemId)
      : -1
    const isRealLineupItem = resolvedLineupIdx !== -1
    if (isRealLineupItem) stage.currentLineupIdx = resolvedLineupIdx

    // Apply/restore Stage Presentation Mode's automatic per-item display routing.
    // Ad-hoc content (no real lineup position) never carries a routing preset,
    // so it's skipped — it can't trigger or clear automatic routing.
    if (isRealLineupItem && lineupItemId !== undefined) onItemWentLive(lineupItemId)

    // Augment the payload for the confidence window with next lines computed from
    // stage.lineup (the same source the stage display uses).  This guarantees
    // payload.nextLines is always present when onShow fires, regardless of whether
    // sendSlide computed them or whether IPC serialisation stripped them.
    if (windows.confidence && !windows.confidence.isDestroyed()) {
      const next = nextLinesFromLineup(stage.currentLineupIdx, slideIndex)
      const confidencePayload = next
        ? { ...payload, nextLines: next.nextLines, nextSectionLabel: next.nextSectionLabel, nextItemType: next.nextItemType }
        : payload
      windows.confidence.webContents.send('slide:show', confidencePayload)
    }

    stage.slide = payload
    stage.blank = false
    stage.nextLines = null
    stage.nextLabel = ''
    stage.nextItemType = null

    // Omit lineupIdx entirely for ad-hoc content instead of sending
    // stage.currentLineupIdx (which would just be whatever was live before this
    // ad-hoc projection) — the PWA controller's 'slide' handler already treats a
    // missing lineupIdx as "leave the active lineup selection alone", so this is
    // what stops projecting a Bible Browser verse from snapping the PWA's active
    // item (and therefore its visible panel) onto an unrelated lineup entry.
    broadcastAll({
      type: 'slide',
      payload,
      lineupIdx: isRealLineupItem ? resolvedLineupIdx : undefined,
      slideIdx: slideIndex ?? -1,
    })
  })

  ipcMain.on('slide:blank', (_event, isBlank: boolean, position?: { lineupItemId: number; slideIndex: number }) => {
    if (windows.projection && !windows.projection.isDestroyed()) {
      windows.projection.webContents.send('slide:blank', isBlank)
    }
    if (windows.confidence && !windows.confidence.isDestroyed()) {
      windows.confidence.webContents.send('slide:blank', isBlank)
    }
    stage.blank = isBlank
    // blank=true → broadcast immediately.
    // blank=false → the subsequent slide:show already implies unblank on the client;
    // no separate broadcast needed (avoids a double repaint on slow devices).
    if (isBlank) {
      // Include the blank slide's position so the PWA controller's slide grid
      // highlight and lineup selection move onto it too, matching the desktop
      // presenter (otherwise the PWA stays highlighted on the prior slide).
      const lineupIdx = position
        ? stage.lineup.findIndex(i => i.id === position.lineupItemId)
        : -1
      if (lineupIdx !== -1 && position) {
        stage.currentLineupIdx = lineupIdx
        broadcastAll({ type: 'blank', isBlank: true, lineupIdx, slideIdx: position.slideIndex })
      } else {
        broadcastAll({ type: 'blank', isBlank: true })
      }
    }
  })

  // Updates the stage display and confidence monitor "next" section.
  // Called when the blank slide is active so both can still show what's coming next.
  ipcMain.on('slide:stageNext', (_event, data: { nextLines: string[]; nextSectionLabel: string; nextItemType?: string }) => {
    stage.nextLines = data.nextLines
    stage.nextLabel = data.nextSectionLabel
    stage.nextItemType = data.nextItemType ?? null
    broadcastAll({ type: 'stageNext', nextLines: data.nextLines, nextSectionLabel: data.nextSectionLabel, nextItemType: data.nextItemType })
    if (windows.confidence && !windows.confidence.isDestroyed()) {
      windows.confidence.webContents.send('slide:stageNext', data)
    }
  })

  // Sends a slide payload only to the confidence window — does not touch projection.
  // Used for audio items where the projection stays blank but the monitor needs context.
  ipcMain.on('slide:confidenceHint', (_event, payload) => {
    if (windows.confidence && !windows.confidence.isDestroyed()) {
      windows.confidence.webContents.send('slide:show', payload)
    }
  })

  ipcMain.on('slide:logo', (_event, show: boolean) => {
    windows.projection?.webContents.send('slide:logo', show)
    // Also forwarded to confidence so Mirror mode (which reuses the projection
    // renderer) reflects the logo screen too — a no-op for Confidence/Blackout
    // mode, which don't render it.
    windows.confidence?.webContents.send('slide:logo', show)
    stage.logo = show
    broadcastAll({ type: 'logo', isLogo: show })
  })

  ipcMain.on('slide:countdown', (_event, data: { targetTime: string; running: boolean; firstUp?: { title: string; artist?: string; sectionLabel: string } }) => {
    if (windows.projection && !windows.projection.isDestroyed()) {
      windows.projection.webContents.send('slide:countdown', data)
    }
    if (windows.confidence && !windows.confidence.isDestroyed()) {
      windows.confidence.webContents.send('slide:countdown', data)
    }
    stage.countdown = data
    broadcastAll({ type: 'countdown', data })
  })

  ipcMain.on('slide:videoControl', (_event, action: 'play' | 'pause' | 'stop') => {
    if (!windows.projection || windows.projection.isDestroyed()) return
    if (action === 'play') {
      // executeJavaScript with userGesture=true creates a trusted user activation
      // in the renderer so vid.play() proceeds with audio, bypassing Chromium's
      // autoplay policy. Two calls cover both timing paths:
      //   - immediate: video already mounted (slide was shown earlier)
      //   - delayed:   video still rendering (slide:show and play arrived together)
      windows.projection.webContents.executeJavaScript('window.__projVideoPlay?.()', true).catch(() => {})
      setTimeout(() => {
        if (!windows.projection || windows.projection.isDestroyed()) return
        windows.projection.webContents.executeJavaScript('window.__projVideoPlay?.()', true).catch(() => {})
      }, 50)
    }
    windows.projection.webContents.send('slide:videoControl', action)
    // Mirrored video is always muted, so it never needs the trusted-gesture
    // dance above — the confidence renderer just calls vid.play() directly.
    windows.confidence?.webContents.send('slide:videoControl', action)
  })

  // Re-issues a trusted-gesture play() call on demand. The immediate/50ms retries
  // above assume the video is ready to play almost instantly; on a slower disk
  // (large files, Windows) it can still be buffering when both fire, so the
  // element's own canplay handler ends up calling play() untrusted — Chromium then
  // starts playback muted rather than silently. The renderer asks for this once
  // canplay actually fires, guaranteeing the play that starts real playback is trusted.
  ipcMain.on('slide:requestVideoPlayGesture', () => {
    if (!windows.projection || windows.projection.isDestroyed()) return
    windows.projection.webContents.executeJavaScript('window.__projVideoPlay?.()', true).catch(() => {})
  })

  ipcMain.on('slide:videoSeek', (_event, time: number) => {
    if (windows.projection && !windows.projection.isDestroyed()) {
      windows.projection.webContents.send('slide:videoSeek', time)
    }
    windows.confidence?.webContents.send('slide:videoSeek', time)
  })

  ipcMain.on('slide:videoLoop', (_event, loop: boolean) => {
    if (windows.projection && !windows.projection.isDestroyed()) {
      windows.projection.webContents.send('slide:videoLoop', loop)
    }
    windows.confidence?.webContents.send('slide:videoLoop', loop)
  })

  // Reports the projection window's actual video playback position — the source of
  // truth for progress, since the presenter's preview is a separate <video> element
  // that can drift from what's actually on screen. Relayed to the presenter (to resync
  // its preview/progress UI) and broadcast to the confidence monitor / PWA controller.
  ipcMain.on('slide:videoProgress', (_event, data: { currentTime: number; duration: number; isPlaying: boolean; lineupItemId?: number }) => {
    if (windows.control && !windows.control.isDestroyed()) {
      windows.control.webContents.send('slide:videoProgress', data)
    }
    if (data.lineupItemId === undefined) return
    const videoState = { isPlaying: data.isPlaying, currentTime: data.currentTime, duration: data.duration, lineupItemId: data.lineupItemId }
    stage.videoState = videoState
    broadcastPwa({ type: 'videoState', ...videoState })
    if (windows.confidence && !windows.confidence.isDestroyed()) {
      windows.confidence.webContents.send('slide:videoState', videoState)
    }
  })
}
