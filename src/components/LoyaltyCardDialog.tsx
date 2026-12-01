import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react'
import { Award, CheckCircle2, Flame, LogOut, ShoppingBasket, Target, Trophy, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { formatCroatianDayCount, formatPrice, type AppState } from '../lib/game'
import { normalizeUsername, usernameValidationMessage } from '../lib/identity'
import type { DailyTitle } from '../lib/titles'
import './LoyaltyCardDialog.css'

interface LoyaltyCardDialogProps {
  open: boolean
  onClose: () => void
  onSignOut: () => Promise<void>
  onSaveUsername: (username: string) => Promise<void>
  displayName: string | null
  highestTitle: DailyTitle | null
  todayTitle: DailyTitle | null
  stats: Pick<AppState, 'totalPoints' | 'totalGames' | 'currentStreak' | 'bestStreak' | 'bestScore' | 'exactGuesses'> | null
}

export function LoyaltyCardDialog({
  open,
  onClose,
  onSignOut,
  onSaveUsername,
  displayName,
  highestTitle,
  todayTitle,
  stats,
}: LoyaltyCardDialogProps) {
  const [signingOut, setSigningOut] = useState(false)
  const [savingUsername, setSavingUsername] = useState(false)
  const [editingUsername, setEditingUsername] = useState(!displayName)
  const [username, setUsername] = useState(displayName ?? '')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const dialogRef = useRef<HTMLElement>(null)

  useEffect(() => {
    if (!open) return
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const previousOverflow = document.body.style.overflow
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
      if (event.key !== 'Tab' || !dialogRef.current) return
      const focusable = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), a[href]',
      ))
      if (!focusable.length) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    document.body.style.overflow = 'hidden'
    dialogRef.current?.querySelector<HTMLElement>('button, input, a[href]')?.focus()
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      document.body.style.overflow = previousOverflow
      previousFocus?.focus()
    }
  }, [open, onClose])

  if (!open) return null

  const stopBackdropClose = (event: MouseEvent<HTMLElement>) => event.stopPropagation()
  const saveUsername = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const validationMessage = usernameValidationMessage(username)
    if (validationMessage) {
      setError(validationMessage)
      return
    }

    setSavingUsername(true)
    setError('')
    setNotice('')
    try {
      await onSaveUsername(normalizeUsername(username))
      setUsername(normalizeUsername(username))
      setEditingUsername(false)
      setNotice('Korisničko ime je spremljeno.')
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Korisničko ime nije spremljeno. Pokušaj ponovno.')
    } finally {
      setSavingUsername(false)
    }
  }

  const signOut = async () => {
    setSigningOut(true)
    setError('')
    try {
      await onSignOut()
      onClose()
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Odjava nije uspjela. Pokušaj ponovno.')
    } finally {
      setSigningOut(false)
    }
  }

  const details = [
    { label: 'Dovršene kupovine', value: stats?.totalGames.toLocaleString('hr-HR') ?? '—', icon: ShoppingBasket },
    { label: 'Najbolja dnevna zarada', value: stats && stats.totalGames ? formatPrice(stats.bestScore) : '—', icon: Award },
    { label: 'Trenutni niz', value: stats ? formatCroatianDayCount(stats.currentStreak) : '—', icon: Flame },
    { label: 'Najbolji niz', value: stats ? formatCroatianDayCount(stats.bestStreak) : '—', icon: Trophy },
    { label: 'Točne procjene', value: stats?.exactGuesses.toLocaleString('hr-HR') ?? '—', icon: Target },
    { label: 'Današnja titula', value: stats ? todayTitle?.name ?? 'Još nije osvojena' : '—', icon: CheckCircle2 },
  ]

  return (
    <div className="modal-backdrop loyalty-backdrop" role="presentation" onMouseDown={onClose}>
      <section
        className="modal loyalty-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="loyalty-dialog-title"
        ref={dialogRef}
        onMouseDown={stopBackdropClose}
      >
        <header className="loyalty-card-header">
          <div className="loyalty-dialog-brand">
            <strong>CIFRA</strong>
            <span>KARTICA VJERNOSTI</span>
          </div>
          <button className="loyalty-close" onClick={onClose} aria-label="Zatvori karticu" type="button">
            <X size={20} aria-hidden="true" />
          </button>
        </header>
        <p className="loyalty-owner-label">VLASNIK KARTICE</p>
        <h2 id="loyalty-dialog-title">{displayName ?? 'Korisničko ime nije postavljeno'}</h2>
        <p className="loyalty-highest-title">
          <Award size={17} aria-hidden="true" />
          <span><strong>Najviša titula:</strong> {highestTitle?.name ?? (stats ? 'Još nema osvojene titule' : 'Titula još nije dostupna')}</span>
        </p>
        <section className="loyalty-lifetime" aria-label="Ukupna virtualna zarada">
          <span>UKUPNA VIRTUALNA ZARADA</span>
          <strong>{stats ? formatPrice(stats.totalPoints) : '—'}</strong>
        </section>
        <dl className="loyalty-stat-grid">
          {details.map(({ label, value, icon: Icon }) => (
            <div className="loyalty-stat" key={label}>
              <dt><Icon size={16} aria-hidden="true" />{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        {!stats && <p className="loyalty-data-note" role="status">Učitavamo podatke računa s CIFRA poslužitelja.</p>}
        <section className="loyalty-username-section" aria-label="Korisničko ime">
          {editingUsername ? (
            <form onSubmit={event => void saveUsername(event)}>
              <label htmlFor="loyalty-username">Korisničko ime</label>
              <div className="loyalty-username-input-row">
                <input
                  id="loyalty-username"
                  autoComplete="username"
                  minLength={3}
                  maxLength={32}
                  pattern="[A-Za-z0-9_-]{3,32}"
                  required
                  value={username}
                  onChange={event => setUsername(event.target.value)}
                />
                <button type="submit" disabled={savingUsername}>
                  {savingUsername ? 'Spremam…' : 'Spremi'}
                </button>
              </div>
              <small>3–32 znaka: slova, brojevi, crtica ili podvlaka.</small>
            </form>
          ) : (
            <button className="loyalty-edit-username" type="button" onClick={() => setEditingUsername(true)}>
              Promijeni korisničko ime
            </button>
          )}
        </section>
        <div className="loyalty-dialog-actions">
          <Link className="primary full" to="/statistika" onClick={onClose}>Otvori knjigu statistike</Link>
          <button className="loyalty-signout" disabled={signingOut} onClick={() => void signOut()} type="button">
            <LogOut size={16} aria-hidden="true" />
            {signingOut ? 'Odjava…' : 'Odjavi se'}
          </button>
        </div>
        {notice && <p className="loyalty-success" role="status">{notice}</p>}
        {error && <p className="auth-error" role="alert">{error}</p>}
      </section>
    </div>
  )
}
