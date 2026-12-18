import { useEffect, useState } from 'react'
import { useStore } from '../store'
import { adminRequest } from '../api'

type SettingRow = { key: string; value: string; updated_at: number }

export function PlatformSettings() {
  const { settings, setSettings, error, setError } = useStore()
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    async function fetchSettings() {
      try {
        const response = await adminRequest<{ data: SettingRow[] }>('/sync/settings')
        const values = Object.fromEntries(
          (response.data ?? []).map((row) => [row.key, row.value]),
        )
        setSettings({
          feeAddress: values.fee_address ?? '',
          minOrderZar: values.min_order_zar ?? '',
        })
        setError(null)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load settings')
      }
    }

    void fetchSettings()
  }, [setSettings, setError])

  const handleSave = () => {
    setNotice(
      'Settings are written by the admin CLI (admin-cli setting set). The Admin API has no settings write endpoint.',
    )
  }

  return (
    <div className="dashboard-page">
      <header className="page-header">
        <h1 className="page-title">Platform Settings</h1>
        <p className="page-description">Configure platform-wide settings for the DAMZ Admin service</p>
      </header>

      <div className="surface-panel">
        <form
          className="form-stack"
          onSubmit={(event) => {
            event.preventDefault()
            handleSave()
          }}
        >
          <div className="form-field">
            <span className="form-label">
              Fee address (Monero subaddress for 5% platform fee)
            </span>
            <input
              value={settings.feeAddress}
              onChange={(e) => setSettings({ ...settings, feeAddress: e.target.value })}
              placeholder="84WsptnLmjTYQjm52SMkhQWsepprkcchNguxdyLkURTSW1WLo3tShTnCRvepijbc2X8GAKPGxJK9hfQhLHzoKSxh7y8Yqrg"
              readOnly
              className="dashboard-input"
            />
            <button
              type="button"
              className="action-button action-secondary action-compact motion-press motion-color"
              onClick={() => void navigator.clipboard.writeText(settings.feeAddress)}
            >
              Copy
            </button>
            <p className="form-helper">
              Set via admin CLI: {'`admin-cli setting set --key fee_address --value "ADDRESS"`'}
            </p>
          </div>

          <div className="form-field">
            <span className="form-label">Minimum order (ZAR)</span>
            <input
              type="number"
              value={settings.minOrderZar}
              onChange={(e) => setSettings({ ...settings, minOrderZar: e.target.value })}
              placeholder="R50.00"
              min="10"
              max="10000"
              readOnly
              className="dashboard-input"
            />
            <p className="form-helper">Default: R50.00. Set via admin CLI.</p>
          </div>

          <button type="submit" className="action-button action-primary motion-press motion-color">
            Save Settings
          </button>
        </form>
      </div>

      {notice && (
        <div className="inline-alert">
          <p className="inline-alert-copy">{notice}</p>
        </div>
      )}

      {error && (
        <div className="inline-alert inline-alert-error">
          <p className="inline-alert-copy">{error}</p>
        </div>
      )}
    </div>
  )
}
