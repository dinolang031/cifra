import type { FormEvent, KeyboardEvent } from 'react'
import { editCashRegisterInput, normalizeCashRegisterInput } from './cashRegisterInput'
import { playSound, unlockAudio } from '../lib/audio'
import './CashRegister.css'

interface CashRegisterProps {
  value: string
  disabled: boolean
  pending: boolean
  error: string
  statusMessage: string
  resolvedOutcome?: 'answered' | 'timed_out'
  resolvedAction?: { label: string; onClick: () => void }
  onChange: (value: string) => void
  onSubmit: () => void
}

const segments: Record<string, string[]> = {
  '0': ['top', 'top-left', 'top-right', 'bottom-left', 'bottom-right', 'bottom'],
  '1': ['top-right', 'bottom-right'],
  '2': ['top', 'top-right', 'middle', 'bottom-left', 'bottom'],
  '3': ['top', 'top-right', 'middle', 'bottom-right', 'bottom'],
  '4': ['top-left', 'top-right', 'middle', 'bottom-right'],
  '5': ['top', 'top-left', 'middle', 'bottom-right', 'bottom'],
  '6': ['top', 'top-left', 'middle', 'bottom-left', 'bottom-right', 'bottom'],
  '7': ['top', 'top-right', 'bottom-right'],
  '8': ['top', 'top-left', 'top-right', 'middle', 'bottom-left', 'bottom-right', 'bottom'],
  '9': ['top', 'top-left', 'top-right', 'middle', 'bottom-right', 'bottom'],
}

const segmentPaths: Record<string, string> = {
  top: 'M8 3H34L38 7L34 11H8L4 7Z',
  'top-right': 'M35 8L39 12V28L35 32L31 28V12Z',
  'bottom-right': 'M35 34L39 38V54L35 58L31 54V38Z',
  bottom: 'M8 55H34L38 59L34 63H8L4 59Z',
  'bottom-left': 'M7 34L11 38V54L7 58L3 54V38Z',
  'top-left': 'M7 8L11 12V28L7 32L3 28V12Z',
  middle: 'M8 29H34L38 33L34 37H8L4 33Z',
}

function DigitalReadout({ value }: { value: string }) {
  const displayValue = (value || '0,00').replaceAll('.', ',')

  return (
    <div className="cash-readout" aria-hidden="true">
      {displayValue.split('').map((character, index) => character === ','
        ? <svg className="cash-decimal" viewBox="0 0 14 64" key={`comma-${index}`}><path d="M9 49L6 60H2L4 49Z" /></svg>
        : <svg className="cash-digit" viewBox="0 0 42 66" key={`${character}-${index}`}>
          {Object.entries(segmentPaths).map(([segment, path]) => (
            <path
              className={segments[character]?.includes(segment) ? 'segment-lit' : 'segment-dim'}
              d={path}
              key={segment}
            />
          ))}
        </svg>)}
    </div>
  )
}

export function CashRegister({
  value,
  disabled,
  pending,
  error,
  statusMessage,
  resolvedOutcome,
  resolvedAction,
  onChange,
  onSubmit,
}: CashRegisterProps) {
  const changeWithKey = (key: string) => {
    if (disabled) return
    const updated = editCashRegisterInput(value, key)
    if (updated !== value) {
      unlockAudio()
      playSound(key === 'clear' || key === 'backspace' ? 'mechanical' : 'key')
      onChange(updated)
    }
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled || event.target instanceof HTMLInputElement) return
    if (/^\d$/.test(event.key) || event.key === ',' || event.key === '.') {
      event.preventDefault()
      changeWithKey(event.key)
    } else if (event.key === 'Backspace') {
      event.preventDefault()
      changeWithKey('backspace')
    } else if (event.key === 'Delete' || event.key === 'Escape') {
      event.preventDefault()
      changeWithKey('clear')
    }
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!disabled) {
      unlockAudio()
      onSubmit()
    }
  }

  return (
    <section className="cash-register" aria-label="Retro blagajna" data-resolved={Boolean(resolvedAction)}>
      <div className="cash-register-brand">
        <span className="cash-brand-mark">C</span>
        <span>CIFRA <small>ELEKTRONSKA BLAGAJNA</small></span>
        <span className="cash-register-model">MODEL 05 · EUR</span>
      </div>

      <div className="cash-register-console" onKeyDown={handleKeyDown}>
        <form className="cash-controls" onSubmit={handleSubmit}>
          <div className="cash-display-bezel">
            <div className="cash-display-heading">
              <span>UNESENA CIJENA</span>
              <span className={`cash-display-light${resolvedOutcome === 'timed_out' ? ' cash-display-light-timeout' : ''}`}>
                <i /> {resolvedOutcome === 'timed_out' ? 'VRIJEME ISTEKLO' : resolvedOutcome === 'answered' ? 'ODGOVOR SPREMLJEN' : 'SPREMNO'}
              </span>
            </div>
            <div className="cash-display-window">
              <span className="cash-currency-symbol">€</span>
              <DigitalReadout value={value} />
              <label className="cash-sr-only" htmlFor="timed-guess">Unesi svoju procjenu u eurima</label>
              <input
                autoComplete="off"
                className="cash-display-input"
                disabled={disabled}
                id="timed-guess"
                inputMode="decimal"
                maxLength={13}
                onChange={event => {
                  const updated = normalizeCashRegisterInput(event.target.value)
                  if (updated !== value) {
                    unlockAudio()
                    playSound('key')
                  }
                  onChange(updated)
                }}
                placeholder="0,00"
                spellCheck={false}
                type="text"
                value={value}
              />
            </div>
            <div className="cash-display-footer">
              <span>PROCJENA KUPCA</span>
              <span>EUR · HR</span>
            </div>
          </div>

          <div className="cash-key-actions">
            <button
              aria-label="Očisti iznos"
              className="cash-function-key"
              disabled={disabled}
              onClick={() => changeWithKey('clear')}
              type="button"
            >
              C <span>OČISTI</span>
            </button>
            <button
              aria-label="Obriši zadnju znamenku"
              className="cash-function-key"
              disabled={disabled}
              onClick={() => changeWithKey('backspace')}
              type="button"
            >
              ⌫ <span>OBRIŠI</span>
            </button>
          </div>

          <div className="cash-keypad" aria-label="Brojčane tipke" role="group">
            {['7', '8', '9', '4', '5', '6', '1', '2', '3'].map(digit => (
              <button
                className="cash-number-key"
                disabled={disabled}
                key={digit}
                onClick={() => changeWithKey(digit)}
                type="button"
              >
                {digit}
              </button>
            ))}
            <button
              className="cash-number-key cash-zero-key"
              disabled={disabled}
              onClick={() => changeWithKey('0')}
              type="button"
            >
              0
            </button>
            <button
              aria-label="Decimalni zarez"
              className="cash-number-key cash-comma-key"
              disabled={disabled}
              onClick={() => changeWithKey('decimal')}
              type="button"
            >
              ,
            </button>
          </div>

          {error && <p className="error cash-error" role="alert">{error}</p>}
          {statusMessage && <p className="timed-pending cash-status" role="status">{statusMessage}</p>}
          {resolvedAction
            ? <button className="cash-confirm-key cash-resolved-action" disabled={pending} onClick={() => { unlockAudio(); resolvedAction.onClick() }} type="button">
              <span className="cash-confirm-symbol">↵</span>
              <span>{pending ? 'SPREMAM…' : resolvedAction.label}</span>
            </button>
            : <button className="cash-confirm-key" disabled={disabled || pending} type="submit">
              <span className="cash-confirm-symbol">↵</span>
              <span>{pending ? 'PROVJERAVAM…' : 'POTVRDI PROCJENU'}</span>
            </button>}
        </form>
      </div>

      <div className="cash-drawer" aria-hidden="true">
        <span className="cash-drawer-lock" />
        <span className="cash-drawer-handle" />
        <span className="cash-drawer-label">CIFRA · BLAGAJNA</span>
      </div>
      <span className="cash-register-foot cash-register-foot-left" />
      <span className="cash-register-foot cash-register-foot-right" />
    </section>
  )
}
