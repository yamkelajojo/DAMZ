import { create } from 'zustand'
import { persist } from 'zustand/middleware'

// Dashboard state — simple single-user store.
// API calls are signed with the Admin DID (see `api.ts`).

export type Screens =
  | 'runner-registry'
  | 'sse-monitor'
  | 'platform-settings'
  | 'wipe-commands'

export type Runner = {
  id: string
  did: string
  onionAddress: string
  displayName: string | null
  status: 'approved' | 'pending' | 'banned'
  lastActiveAt: number | null
}

export type SseEvent = {
  id: string
  type: string
  timestamp: number
  message: string
}

export type PlatformSettingsType = {
  feeAddress: string
  minOrderZar: string
}

export type WipeCommand = {
  id: string
  targetDid: string
  targetApp: 'customer' | 'runner'
  reason: string
  nonce: string
  issuedAt: number
  expiresAt: number
  status: 'pending' | 'accepted' | 'completed' | 'expired' | 'cancelled'
}

export type DashboardState = {
  currentScreen: Screens
  setCurrentScreen: (screen: Screens) => void

  runners: Runner[]
  setRunners: (runners: Runner[]) => void
  loadingRunners: boolean
  setLoadingRunners: (loading: boolean) => void

  events: SseEvent[]
  setEvents: (events: SseEvent[]) => void
  addEvent: (event: SseEvent) => void
  loadingEvents: boolean
  setLoadingEvents: (loading: boolean) => void

  settings: PlatformSettingsType
  setSettings: (settings: PlatformSettingsType) => void

  wipeCommands: WipeCommand[]
  setWipeCommands: (commands: WipeCommand[]) => void
  loadingWipeCommands: boolean
  setLoadingWipeCommands: (loading: boolean) => void

  error: string | null
  setError: (error: string | null) => void
  clearError: () => void
}

/** Newest first, bounded so a long-running monitor cannot grow without limit. */
const MAX_EVENTS = 50

export const useStore = create<DashboardState>()(
  persist(
    (set) => ({
      currentScreen: 'runner-registry',
      setCurrentScreen: (screen) => set({ currentScreen: screen }),

      runners: [],
      setRunners: (runners) => set({ runners }),
      loadingRunners: false,
      setLoadingRunners: (loading) => set({ loadingRunners: loading }),

      events: [],
      setEvents: (events) => set({ events: events.slice(0, MAX_EVENTS) }),
      addEvent: (event) =>
        set((state) => ({ events: [event, ...state.events].slice(0, MAX_EVENTS) })),
      loadingEvents: false,
      setLoadingEvents: (loading) => set({ loadingEvents: loading }),

      settings: {
        feeAddress: '',
        minOrderZar: 'R50.00',
      },
      setSettings: (settings) => set({ settings }),

      wipeCommands: [],
      setWipeCommands: (commands) => set({ wipeCommands: commands }),
      loadingWipeCommands: false,
      setLoadingWipeCommands: (loading) => set({ loadingWipeCommands: loading }),

      error: null,
      setError: (error) => set({ error }),
      clearError: () => set({ error: null }),
    }),
    {
      name: 'damz-dashboard-storage',
      // Persist only the operator's view preferences. Cached API data and
      // transient loading/error flags must not survive a reload: they would
      // show stale runners or a stuck spinner before the first fetch.
      partialize: (state) => ({
        currentScreen: state.currentScreen,
        settings: state.settings,
      }),
    }
  )
)
