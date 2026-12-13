import { create } from 'zustand'

export type LineupItemType = 'song' | 'scripture' | 'media' | 'media_collection' | 'countdown' | 'announcement' | 'note' | 'section' | 'bible' | 'music_player' | 'custom_text'

export type DisplayRoutingPreset = 'default' | 'stage_only' | 'both_screens'

export interface CustomTextSlide {
  id: string
  text: string
}

export interface LineupItem {
  id: number
  serviceDateId: number
  songId: number | null
  itemType: LineupItemType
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
  song: {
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
    sections: { id: number; songId: number; type: string; label: string; lyrics: string; orderIndex: number }[]
  } | null
}

export interface ServiceDate {
  id: number
  date: string
  label: string
  status: 'empty' | 'in-progress' | 'ready'
  notes: string | null
  syncUuid: string | null
  createdAt: string
  updatedAt: string
}

interface ServiceStore {
  services: ServiceDate[]
  selectedService: ServiceDate | null
  lineup: LineupItem[]
  loading: boolean

  loadServices: () => Promise<void>
  selectService: (service: ServiceDate) => Promise<void>
  createService: (date: string, label: string) => Promise<ServiceDate>
  updateService: (id: number, data: { label?: string; date?: string }) => Promise<void>
  updateStatus: (id: number, status: 'empty' | 'in-progress' | 'ready') => Promise<void>
  deleteService: (id: number) => Promise<void>

  loadLineup: (serviceDateId: number) => Promise<void>
  patchLineupItemSectionOrder: (lineupItemId: number, sectionIds: number[]) => void
  patchImageScaleMode: (lineupItemId: number, mode: 'cover' | 'contain' | 'stretch') => void
  setDisplayRouting: (lineupItemId: number, routing: DisplayRoutingPreset | null) => void
  addSongToLineup: (songId: number) => Promise<void>
  addScriptureToLineup: (data: { title: string; scriptureRef: string }) => Promise<void>
  addMediaToLineup: (data: { title: string; mediaPath: string }) => Promise<void>
  addMediaCollectionToLineup: (data: { title: string; items: string[] }) => Promise<void>
  setMediaCollectionConfig: (lineupItemId: number, patch: { items?: string[]; autoAdvance?: boolean; intervalSeconds?: number; loop?: boolean }) => Promise<void>
  addMusicPlayerToLineup: () => Promise<void>
  setMusicPlayerDir: (lineupItemId: number, dirPath: string | null) => Promise<void>
  addCountdownToLineup: () => Promise<void>
  addBibleBrowserToLineup: () => Promise<void>
  addAnnouncementToLineup: (data: { title: string; content: string }) => Promise<void>
  addCustomTextToLineup: (data: { title: string; slides: CustomTextSlide[] }) => Promise<void>
  updateCustomText: (lineupItemId: number, data: { title?: string; slides?: CustomTextSlide[] }) => Promise<void>
  addSectionToLineup: (title: string) => Promise<void>
  removeSongFromLineup: (lineupItemId: number) => Promise<void>
  toggleSection: (lineupItemId: number, sectionId: number, included: boolean) => Promise<void>
  reorderLineup: (orderedIds: number[]) => Promise<void>
  mediaLoopPrefs: Record<number, boolean>
  setMediaLoop: (lineupItemId: number, loop: boolean) => void
}

export const useServiceStore = create<ServiceStore>((set, get) => ({
  services: [],
  selectedService: null,
  lineup: [],
  loading: false,
  mediaLoopPrefs: {},
  setMediaLoop: (lineupItemId, loop) => set(state => ({ mediaLoopPrefs: { ...state.mediaLoopPrefs, [lineupItemId]: loop } })),

  loadServices: async () => {
    set({ loading: true })
    const services = await window.worshipsync.services.getAll()
    set({ services, loading: false })
  },

  selectService: async (service: ServiceDate) => {
    set({ selectedService: service })
    await get().loadLineup(service.id)
  },

  createService: async (date: string, label: string) => {
    const service = await window.worshipsync.services.create({ date, label, status: 'empty' }) as ServiceDate
    await get().loadServices()
    return service
  },

  updateService: async (id: number, data: { label?: string; date?: string }) => {
    await window.worshipsync.services.update(id, data)
    await get().loadServices()
    const updated = get().services.find(s => s.id === id)
    if (updated && get().selectedService?.id === id) set({ selectedService: updated })
  },

  updateStatus: async (id: number, status: 'empty' | 'in-progress' | 'ready') => {
    await window.worshipsync.services.updateStatus(id, status)
    await get().loadServices()
    const updated = get().services.find(s => s.id === id)
    if (updated) set({ selectedService: updated })
  },

  deleteService: async (id: number) => {
    await window.worshipsync.services.delete(id)
    set({ selectedService: null, lineup: [] })
    await get().loadServices()
  },

  loadLineup: async (serviceDateId: number) => {
    const lineup = await window.worshipsync.lineup.getForService(serviceDateId) as LineupItem[]
    set({ lineup })
  },

  patchLineupItemSectionOrder: (lineupItemId: number, sectionIds: number[]) => {
    set(state => ({
      lineup: state.lineup.map(item =>
        item.id === lineupItemId
          ? { ...item, sectionOrder: JSON.stringify(sectionIds) }
          : item
      ),
    }))
  },

  patchImageScaleMode: (lineupItemId: number, mode: 'cover' | 'contain' | 'stretch') => {
    set(state => ({
      lineup: state.lineup.map(item =>
        item.id === lineupItemId ? { ...item, imageScaleMode: mode } : item
      ),
    }))
    window.worshipsync.lineup.setImageScaleMode(lineupItemId, mode)
  },

  setDisplayRouting: (lineupItemId: number, routing: DisplayRoutingPreset | null) => {
    set(state => ({
      lineup: state.lineup.map(item =>
        item.id === lineupItemId ? { ...item, displayRouting: routing } : item
      ),
    }))
    window.worshipsync.lineup.setDisplayRouting(lineupItemId, routing)
  },

  addSongToLineup: async (songId: number) => {
    const { selectedService } = get()
    if (!selectedService) return
    await window.worshipsync.lineup.addSong(selectedService.id, songId)
    await get().loadLineup(selectedService.id)
    if (selectedService.status === 'empty') await get().updateStatus(selectedService.id, 'in-progress')
  },

  addScriptureToLineup: async (data: { title: string; scriptureRef: string }) => {
    const { selectedService } = get()
    if (!selectedService) return
    await window.worshipsync.lineup.addScripture(selectedService.id, data)
    await get().loadLineup(selectedService.id)
    if (selectedService.status === 'empty') await get().updateStatus(selectedService.id, 'in-progress')
  },

  addMediaToLineup: async (data: { title: string; mediaPath: string }) => {
    const { selectedService } = get()
    if (!selectedService) return
    await window.worshipsync.lineup.addMedia(selectedService.id, data)
    await get().loadLineup(selectedService.id)
    if (selectedService.status === 'empty') await get().updateStatus(selectedService.id, 'in-progress')
  },

  addMediaCollectionToLineup: async (data: { title: string; items: string[] }) => {
    const { selectedService } = get()
    if (!selectedService) return
    await window.worshipsync.lineup.addMediaCollection(selectedService.id, data)
    await get().loadLineup(selectedService.id)
    if (selectedService.status === 'empty') await get().updateStatus(selectedService.id, 'in-progress')
  },

  setMediaCollectionConfig: async (lineupItemId, patch) => {
    const { selectedService } = get()
    await window.worshipsync.lineup.setMediaCollectionConfig(lineupItemId, patch)
    if (selectedService) await get().loadLineup(selectedService.id)
  },

  addMusicPlayerToLineup: async () => {
    const { selectedService } = get()
    if (!selectedService) return
    await window.worshipsync.lineup.addMusicPlayer(selectedService.id)
    await get().loadLineup(selectedService.id)
    if (selectedService.status === 'empty') await get().updateStatus(selectedService.id, 'in-progress')
  },

  setMusicPlayerDir: async (lineupItemId, dirPath) => {
    const { selectedService } = get()
    await window.worshipsync.lineup.setMusicPlayerDir(lineupItemId, dirPath)
    if (selectedService) await get().loadLineup(selectedService.id)
  },

  addCountdownToLineup: async () => {
    const { selectedService } = get()
    if (!selectedService) return
    await window.worshipsync.lineup.addCountdown(selectedService.id)
    await get().loadLineup(selectedService.id)
    if (selectedService.status === 'empty') await get().updateStatus(selectedService.id, 'in-progress')
  },

  addBibleBrowserToLineup: async () => {
    const { selectedService } = get()
    if (!selectedService) return
    await window.worshipsync.lineup.addBible(selectedService.id)
    await get().loadLineup(selectedService.id)
    if (selectedService.status === 'empty') await get().updateStatus(selectedService.id, 'in-progress')
  },

  addAnnouncementToLineup: async (data) => {
    const { selectedService } = get()
    if (!selectedService) return
    await window.worshipsync.lineup.addAnnouncement(selectedService.id, data)
    await get().loadLineup(selectedService.id)
    if (selectedService.status === 'empty') await get().updateStatus(selectedService.id, 'in-progress')
  },

  addCustomTextToLineup: async (data: { title: string; slides: CustomTextSlide[] }) => {
    const { selectedService } = get()
    if (!selectedService) return
    await window.worshipsync.lineup.addCustomText(selectedService.id, { title: data.title, customText: JSON.stringify({ slides: data.slides }) })
    await get().loadLineup(selectedService.id)
    if (selectedService.status === 'empty') await get().updateStatus(selectedService.id, 'in-progress')
  },

  updateCustomText: async (lineupItemId: number, data: { title?: string; slides?: CustomTextSlide[] }) => {
    const { selectedService } = get()
    await window.worshipsync.lineup.updateCustomText(lineupItemId, {
      title: data.title,
      customText: data.slides ? JSON.stringify({ slides: data.slides }) : undefined,
    })
    if (selectedService) await get().loadLineup(selectedService.id)
  },

  addSectionToLineup: async (title: string) => {
    const { selectedService } = get()
    if (!selectedService) return
    await window.worshipsync.lineup.addSection(selectedService.id, { title })
    await get().loadLineup(selectedService.id)
  },

  removeSongFromLineup: async (lineupItemId: number) => {
    const { selectedService } = get()
    if (!selectedService) return
    await window.worshipsync.lineup.removeSong(lineupItemId)
    await get().loadLineup(selectedService.id)
  },

  toggleSection: async (lineupItemId: number, sectionId: number, included: boolean) => {
    await window.worshipsync.lineup.toggleSection(lineupItemId, sectionId, included)
    const { selectedService } = get()
    if (selectedService) await get().loadLineup(selectedService.id)
  },

  reorderLineup: async (orderedIds: number[]) => {
    const { selectedService } = get()
    if (!selectedService) return
    await window.worshipsync.lineup.reorder(selectedService.id, orderedIds)
    await get().loadLineup(selectedService.id)
  }
}))
