import { updateSettings } from '../db/database'
import { useSettings } from '../db/hooks'
import { PAPER_SIZES } from '../utils/printProfiles'
import { inputClass } from './ui'

/** Which paper is in the printer. Shared by Settings and the print panel. */
export function PaperSelect({ className = '' }: { className?: string }) {
  const s = useSettings()
  return (
    <select
      className={`${inputClass} ${className}`}
      value={s.paperSize}
      onChange={(e) => updateSettings({ paperSize: e.target.value })}
    >
      <option value="auto">Choose in print dialog</option>
      {PAPER_SIZES.map((p) => (
        <option key={p.key} value={p.key}>
          {p.name}
        </option>
      ))}
      <option value="design">Same as the design</option>
      <option value="custom">
        Custom ({s.customPaperWidthMm}×{s.customPaperHeightMm} mm)
      </option>
    </select>
  )
}

/** Manual / Automatic printing switch. Shared by Settings and the dashboard. */
export function PrintModeSwitch() {
  const auto = useSettings().autoPrintOnAccept
  const option = (value: boolean, label: string) => (
    <button
      type="button"
      aria-pressed={auto === value}
      onClick={() => updateSettings({ autoPrintOnAccept: value })}
      className={`min-h-12 flex-1 rounded-lg px-4 font-medium ${auto === value ? 'bg-rose-600 text-white shadow' : 'text-slate-700'}`}
    >
      {label}
    </button>
  )
  return (
    <div className="flex gap-1 rounded-xl bg-slate-100 p-1" role="group" aria-label="Printing mode">
      {option(false, 'Manual')}
      {option(true, 'Automatic')}
    </div>
  )
}
