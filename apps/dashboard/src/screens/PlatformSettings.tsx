import { useStore } from '../store'
import { useEffect } from 'react'

export function PlatformSettings() {
  const {
    settings,
    setSettings,
    currentScreen,
    setCurrentScreen,
    error,
    setError,
    clearError,
  } = useStore()

  useEffect(() => {
    async function fetchSettings() {
      try {
        const response = await fetch('http://admin.onion:3002/sync/settings', {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
          },
        })

        if (!response.ok) throw new Error(`HTTP ${response.status}`)

        const data = await response.json()
        setSettings({
          feeAddress: data.feeAddress || settings.feeAddress,
          minOrderZar: data.minOrderZar || settings.minOrderZar,
        })
      } catch (err: any) {
        console.error('Failed to fetch settings:', err)
        setError(err.message || 'Failed to load settings')
      }
    }

    fetchSettings()
  }, [setSettings, error, clearError])

  const handleSave = async () => {
    setError(null)
    try {
      const response = await fetch('http://admin.onion:3002/settings', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          feeAddress: settings.feeAddress,
          minOrderZar: settings.minOrderZar,
        }),
      })

      if (!response.ok) throw new Error(`HTTP ${response.status}`)

      alert('Settings saved successfully')
    } catch (err: any) {
      console.error('Failed to save settings:', err)
      setError(err.message || 'Failed to save settings')
      alert(`Failed to save settings: ${err.message}`)
    }
  }

  return (
    <div className="space-y-6">
      <header className="border-b border-gray-200 pb-6">
        <h1 className="text-3xl font-bold text-gray-900">Platform Settings</h1>
        <p className="text-gray-600 mt-1">Configure platform-wide settings for the DAMZ Admin service</p>
      </header>

      <div className="border rounded-md p-6 bg-gray-50">
        <form className="space-y-4">
          <div>
            <span className="block text-sm font-medium text-gray-700 mb-2">
              Fee address (Monero subaddress for 5% platform fee)
            </span>
            <input
              value={settings.feeAddress}
              onChange={(e) =>
                setSettings({ ...settings, feeAddress: e.target.value })
              }
              placeholder="84WsptnLmjTYQjm52SMkhQWsepprkcchNguxdyLkURTSW1WLo3tShTnCRvepijbc2X8GAKPGxJK9hfQhLHzoKSxh7y8Yqrg"
              disabled={true}
              className="motion-color w-full rounded-md border border-gray-200 px-3 py-2 bg-gray-100 text-sm"
            />
            <button
              className="motion-press motion-color mt-2 inline-flex items-center gap-2 rounded-md border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50"
              onClick={() => navigator.clipboard.writeText(settings.feeAddress)
            }
            >
              Copy
            </button>
            <p className="text-xs text-gray-500 mt-1">
              Set via admin CLI: `admin-cli setting set --key fee_address --value "ADDRESS"`
            </p>
          </div>

          <div>
            <span className="block text-sm font-medium text-gray-700 mb-2">
              Minimum order (ZAR)
            </span>
            <input
              type="number"
              value={settings.minOrderZar}
              onChange={(e) =>
                setSettings({ ...settings, minOrderZar: e.target.value })
              }
              placeholder="R50.00"
              min="10"
              max="10000"
              className="motion-color w-full rounded-md border border-gray-200 px-3 py-2 bg-gray-100 text-sm"
            />
            <p className="text-xs text-gray-500 mt-1">Default: R50.00. Set via admin CLI or this dashboard.</p>
          </div>

          <button
            type="submit"
            onClick={handleSave}
            className="motion-press motion-color w-full rounded-md bg-gray-900 py-2 text-lg font-medium text-white hover:bg-gray-800"
          >
            Save Settings
          </button>
        </form>
      </div>

      {error && (
        <div className="mt-4 p-4 rounded-md bg-gray-50 border border-red-200">
          <p className="text-sm text-red-600">{error}</p>
        </div>
      )}
    </div>
  )
}