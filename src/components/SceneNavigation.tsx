import { useEffect, useState } from 'react'
import { Award, Flame, Menu, UserRound, X } from 'lucide-react'
import { NavLink, useLocation } from 'react-router-dom'
import { formatCroatianDayCount, millisecondsUntilNextCroatiaDay, type AppState } from '../lib/game'
import type { DailyTitle } from '../lib/titles'
import { SoundToggle } from './SoundToggle'

interface SceneNavigationProps {
  state: AppState
  signedIn: boolean
  hasServerAccountData: boolean
  displayName: string | null
  highestTitle: DailyTitle | null
  howOpen: boolean
  soundEnabled: boolean
  onSoundToggle: () => void
  onHow: () => void
  onAccount: () => void
  onLoyalty: () => void
}
function StreakBadge({ count }: { count: number | null }) {
  const label = count === null ? 'Niz nije dostupan' : formatCroatianDayCount(count)
  return (
    <div className="streak-badge" aria-label={label} title={label}>
      <Flame size={16} aria-hidden="true" />
      <strong>{count === null ? '—' : count}</strong>
      <span>{count === null ? '' : label.replace(/^\d+\s/, '')}</span>
    </div>
  )
}

function sceneForPath(path: string, howOpen: boolean) {
  if (howOpen) return 'noticeboard'
  if (path === '/igra') return 'checkout'
  if (path === '/rezultat') return 'results'
  if (path === '/statistika') return 'ledger'
  if (path === '/ljestvica') return 'recognition'
  return 'storefront'
}

export function SceneNavigation({
  state,
  signedIn,
  hasServerAccountData,
  displayName,
  highestTitle,
  howOpen,
  soundEnabled,
  onSoundToggle,
  onHow,
  onAccount,
  onLoyalty,
}: SceneNavigationProps) {
  const location = useLocation()
  const [open, setOpen] = useState(false)
  const [countdown, setCountdown] = useState(millisecondsUntilNextCroatiaDay)
  const scene = sceneForPath(location.pathname, howOpen)
  const isHome = location.pathname === '/'
  const streak = signedIn && !hasServerAccountData ? null : state.currentStreak
  const totalSeconds = Math.ceil(countdown / 1000)
  const [hours, minutes, seconds] = [Math.floor(totalSeconds / 3600), Math.floor(totalSeconds / 60) % 60, totalSeconds % 60]
    .map(value => String(value).padStart(2, '0'))
  const resolvedToday = state.timedDaily && state.daily && state.timedDaily.date === state.daily.date
    ? state.timedDaily.questions.filter(question => question.outcome !== 'active').length
    : 0
  const continuingToday = Boolean(state.timedDaily?.date === state.daily.date && !state.timedDaily.completed && resolvedToday > 0)

  useEffect(() => {
    const update = () => setCountdown(millisecondsUntilNextCroatiaDay())
    const interval = window.setInterval(update, 1000)
    return () => window.clearInterval(interval)
  }, [])

  return (
    <header
      className={`navbar navbar-scene-${scene}${isHome ? ' navbar-home' : ''}`}
      data-scene={scene}
    >
      <div className="nav-inner">
        {isHome && (
          <div className="nav-challenge-countdown" aria-label="Vrijeme do sljedećeg dnevnog izazova">
            <span>Novi izazov za</span>
            <strong aria-label={`${hours} sati, ${minutes} minuta, ${seconds} sekundi`}>{hours}:{minutes}:{seconds}</strong>
            {continuingToday && <small>{resolvedToday}/5 skenirano</small>}
          </div>
        )}
        <nav className={open ? 'nav-links open' : 'nav-links'} id="primary-navigation" aria-label="Glavna navigacija">
          <NavLink to="/" end onClick={() => setOpen(false)}>Početna</NavLink>
          <NavLink to="/statistika" onClick={() => setOpen(false)}>Statistika</NavLink>
          <button onClick={() => { setOpen(false); onHow() }} type="button">Kako igrati</button>
          {(isHome || scene === 'checkout' || scene === 'results') && (
            <span className="nav-mobile-streak">
              <Flame size={15} aria-hidden="true" />
              <strong>{streak === null ? 'Niz nije dostupan' : formatCroatianDayCount(streak)}</strong>
            </span>
          )}
          {signedIn && highestTitle && (
            <span className="nav-mobile-title">
              <Award size={15} aria-hidden="true" />
              Najviša titula: {highestTitle.name}
            </span>
          )}
        </nav>
        <div className="nav-actions">
          <SoundToggle enabled={soundEnabled} onToggle={onSoundToggle} />
          <StreakBadge count={streak} />
          <button
            aria-label={signedIn
              ? `Otvori karticu vjernosti za ${displayName ?? 'postavljanje korisničkog imena'}`
              : 'Prijava'}
            className="account-button profile-button"
            onClick={() => signedIn ? onLoyalty() : onAccount()}
            type="button"
          >
            <UserRound size={15} aria-hidden="true" />
            {signedIn
              ? (
                <span className="nav-account-identity">
                  <strong>{displayName ?? 'Postavi ime'}</strong>
                  <small>{highestTitle?.name ?? (hasServerAccountData ? 'Još nema titule' : 'Učitavamo podatke')}</small>
                </span>
              )
              : <span>Prijava</span>}
          </button>
          <button
            aria-controls="primary-navigation"
            aria-expanded={open}
            aria-label={open ? 'Zatvori navigaciju' : 'Otvori navigaciju'}
            className="menu-button"
            onClick={() => setOpen(value => !value)}
            type="button"
          >
            {open ? <X size={19} aria-hidden="true" /> : <Menu size={19} aria-hidden="true" />}
          </button>
        </div>
      </div>
    </header>
  )
}
