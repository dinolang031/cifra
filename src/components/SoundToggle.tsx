import { Volume2, VolumeX } from 'lucide-react'

interface SoundToggleProps {
  enabled: boolean
  onToggle: () => void
}

export function SoundToggle({ enabled, onToggle }: SoundToggleProps) {
  const label = enabled ? 'Isključi zvučne efekte' : 'Uključi zvučne efekte'

  return (
    <button
      aria-label={label}
      aria-pressed={enabled}
      className="sound-toggle"
      onClick={onToggle}
      title={label}
      type="button"
    >
      {enabled ? <Volume2 size={16} aria-hidden="true" /> : <VolumeX size={16} aria-hidden="true" />}
      <span>{enabled ? 'Zvuk uključen' : 'Zvuk isključen'}</span>
    </button>
  )
}
