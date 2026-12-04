import { create } from 'zustand'
import { persist } from 'zustand/middleware'

// Dashboard state — simple single-user store
// Option C: .onion auth boundary. No DID signing per request.
// All API calls go to admin service .onion over Tor.

export type DashboardState = {
  // Current screen navigation
  currentScreen: 'runner-registry' | 'sse-monitor' | 'platform-settings' | 'wipe-commands'
  setCurrentScreen: (screen: DashboardState['currentScreen']) => void

  // Runner registry data
  runners: Runner[]
  setRunners: (runners: Runner[]) => void
  loadingRunners: boolean
  setLoadingRunners: (loading: boolean) => void

  // SSE events
  events: SseEvent[]
  setEvents: (events: SseEvent[]) => void
  loadingEvents: boolean
  setLoadingEvents: (loading: boolean) => void

  // Platform settings
  settings: PlatformSettingsType
  setSettings: (settings: PlatformSettingsType) => void

  // Wipe commands
  wipeCommands: WipeCommand[]
  setWipeCommands: (commands: WipeCommand[]) => void
  loadingWipeCommands: boolean
  setLoadingWipeCommands: (loading: boolean) => void

  // Error handling
  error: string | null
  setError: (error: string | null) => void
  clearError: () => void
}

interface Runner {
  id: string
  did: string
  onionAddress: string
  displayName: string | null
  status: 'approved' | 'pending' | 'banned'
  lastActiveAt: number | null
}

interface SseEvent {
  id: string
  type: 'strike.created' | 'runner.banned' | 'dispute.updated' | 'setting.changed' | 'wipe.pending'
  timestamp: number
  message: string
}

interface PlatformSettingsType {
  feeAddress: string
  minOrderZar: string
}

interface WipeCommand {
  id: string
  targetDid: string
  targetApp: 'customer' | 'runner'
  reason: 'device_lost' | 'device_retired' | 'security_incident'
  nonce: string
  issuedAt: number
  expiresAt: number
  status: 'pending' | 'accepted' | 'completed' | 'expired' | 'cancelled'
}

export const useStore = create<DashboardState>(
  persist(
    (set) => ({
      currentScreen: 'runner-registry',
      setCurrentScreen: (screen) => set({ currentScreen: screen }),

      runners: [],
      setRunners: (runners) => set({ runners }),
      loadingRunners: false,
      setLoadingRunners: (loading) => set({ loadingRunners: loading }),

      events: [],
      setEvents: (events) => set({ events }),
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
      // Only persist non-sensitive data. Nothing secret in this store.
      // The .onion boundary provides network auth; store is just UI state.
    }
  )
)