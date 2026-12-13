import { describe, expect, it } from 'vitest'
import { DisplayStateMachine } from '../displayStateMachine'

describe('DisplayStateMachine', () => {
  it('defaults to confidence mode with no blackout', () => {
    const m = new DisplayStateMachine()
    expect(m.getState()).toEqual({
      mainBlackout: false,
      confidenceMode: 'confidence',
      stagePresentationActive: false,
      autoRouting: null,
      canRestore: false,
    })
  })

  it('manual confidence mode / blackout toggles apply directly', () => {
    const m = new DisplayStateMachine()
    expect(m.setConfidenceMode('mirror').confidenceMode).toBe('mirror')
    expect(m.setMainBlackout(true).mainBlackout).toBe(true)
  })

  it('Stage Presentation activates mainBlackout+mirror and can restore back', () => {
    const m = new DisplayStateMachine()
    m.setConfidenceMode('confidence')
    const activated = m.activateStagePresentation()
    expect(activated.mainBlackout).toBe(true)
    expect(activated.confidenceMode).toBe('mirror')
    expect(activated.stagePresentationActive).toBe(true)
    expect(activated.canRestore).toBe(true)

    const restored = m.restoreDisplays()
    expect(restored).toEqual({
      mainBlackout: false,
      confidenceMode: 'confidence',
      stagePresentationActive: false,
      autoRouting: null,
      canRestore: false,
    })
  })

  it('restoreDisplays is a safe no-op fallback to defaults when nothing is pending', () => {
    const m = new DisplayStateMachine()
    m.setMainBlackout(true) // manual, no snapshot taken
    const restored = m.restoreDisplays()
    expect(restored.mainBlackout).toBe(false)
    expect(restored.confidenceMode).toBe('confidence')
  })

  it('item auto-routing applies stage_only and restores on leaving the item', () => {
    const m = new DisplayStateMachine()
    const entered = m.onItemWentLive(1, 'stage_only')
    expect(entered.mainBlackout).toBe(true)
    expect(entered.confidenceMode).toBe('mirror')
    expect(entered.autoRouting).toEqual({ lineupItemId: 1, preset: 'stage_only' })

    const left = m.onItemWentLive(2, 'default')
    expect(left.mainBlackout).toBe(false)
    expect(left.confidenceMode).toBe('confidence')
    expect(left.autoRouting).toBeNull()
  })

  it('both_screens routes projection normally but mirrors confidence', () => {
    const m = new DisplayStateMachine()
    const entered = m.onItemWentLive(1, 'both_screens')
    expect(entered.mainBlackout).toBe(false)
    expect(entered.confidenceMode).toBe('mirror')
  })

  it('re-triggering the same live item is a no-op (no flicker on slide advance)', () => {
    const m = new DisplayStateMachine()
    m.onItemWentLive(1, 'stage_only')
    m.setConfidenceMode('blackout') // pretend operator manually overrode
    const again = m.onItemWentLive(1, 'stage_only')
    // Must NOT reapply the preset or touch autoRouting bookkeeping — same item.
    expect(again.confidenceMode).toBe('blackout')
    expect(again.autoRouting).toBeNull()
  })

  it('manual override while an auto-routed item is live is preserved when leaving it', () => {
    const m = new DisplayStateMachine()
    m.onItemWentLive(1, 'stage_only')
    // Operator manually changes their mind mid-item.
    const manual = m.setConfidenceMode('confidence')
    expect(manual.autoRouting).toBeNull() // manual action cancelled the pending auto-restore

    // Leaving item 1 for item 2 (no preset) must NOT snap back to item 1's
    // pre-routing state — the manual choice sticks. mainBlackout stays exactly
    // what the stage_only preset left it at (true) since the operator only
    // manually touched confidenceMode, never mainBlackout.
    const left = m.onItemWentLive(2, null)
    expect(left.confidenceMode).toBe('confidence')
    expect(left.mainBlackout).toBe(true)
  })

  it('activating Stage Presentation while an item auto-routing is pending discards it without restoring', () => {
    const m = new DisplayStateMachine()
    m.onItemWentLive(1, 'both_screens')
    const activated = m.activateStagePresentation()
    expect(activated.autoRouting).toBeNull()
    expect(activated.mainBlackout).toBe(true)
    expect(activated.confidenceMode).toBe('mirror')

    // Leaving item 1 afterward must not restore anything — the auto session was discarded.
    const left = m.onItemWentLive(2, null)
    expect(left.mainBlackout).toBe(true) // unchanged — still whatever Stage Presentation set
    expect(left.confidenceMode).toBe('mirror')
  })

  it('restoreDisplays prefers the manual snapshot but falls back to a pending auto snapshot', () => {
    const m = new DisplayStateMachine()
    m.setMainBlackout(true) // baseline non-default state, no snapshot
    m.onItemWentLive(1, 'stage_only') // auto snapshot captures {mainBlackout:true, confidence}
    const restored = m.restoreDisplays()
    expect(restored.mainBlackout).toBe(true)
    expect(restored.confidenceMode).toBe('confidence')
  })

  it('consecutive stage_only items each get independent restore points', () => {
    const m = new DisplayStateMachine()
    m.onItemWentLive(1, 'stage_only')
    const second = m.onItemWentLive(2, 'stage_only')
    expect(second.autoRouting).toEqual({ lineupItemId: 2, preset: 'stage_only' })

    const left = m.onItemWentLive(3, null)
    expect(left.mainBlackout).toBe(false)
    expect(left.confidenceMode).toBe('confidence')
  })

  it('reset clears all snapshots and returns to defaults', () => {
    const m = new DisplayStateMachine()
    m.onItemWentLive(1, 'stage_only')
    m.activateStagePresentation()
    const reset = m.reset()
    expect(reset).toEqual({
      mainBlackout: false,
      confidenceMode: 'confidence',
      stagePresentationActive: false,
      autoRouting: null,
      canRestore: false,
    })
    // And lastLiveLineupItemId is cleared too — re-entering item 1 applies again.
    const entered = m.onItemWentLive(1, 'stage_only')
    expect(entered.mainBlackout).toBe(true)
  })
})
