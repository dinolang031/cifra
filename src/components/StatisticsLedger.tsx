import { useState } from 'react'
import { Award, BookOpen, CheckCircle2, Flame, Gamepad2, Target, Trophy } from 'lucide-react'
import { Link } from 'react-router-dom'
import { formatCroatianDate, formatCroatianDayCount, formatPrice, type AppState } from '../lib/game'
import { buildEarningsLedger, MAX_DAILY_EARNINGS } from '../lib/statistics'
import { dailyTitleProgress, type DailyTitle } from '../lib/titles'
import './StatisticsLedger.css'

interface StatisticsLedgerProps {
  state: AppState
  today: string
  displayName: string | null
  highestTitle: DailyTitle | null
  loading: boolean
  error: string
  isGuest: boolean
  onRetry: () => void
  onRegister: () => void
}

function formatEarnings(value: number | null) {
  return value === null ? '—' : formatPrice(value)
}

function shortDate(date: string) {
  return `${date.slice(8, 10)}.${date.slice(5, 7)}.`
}

export function StatisticsLedger({
  state,
  today,
  displayName,
  highestTitle,
  loading,
  error,
  isGuest,
  onRetry,
  onRegister,
}: StatisticsLedgerProps) {
  const [selectedDate, setSelectedDate] = useState('')
  const days = buildEarningsLedger(state.history, today)
  const hasRecentHistory = days.some(day => day.score !== null)
  const selectedDay = days.find(day => day.date === selectedDate) ?? days[days.length - 1]
  const accuracyValues = state.history.map(entry => entry.accuracy).filter((value): value is number => value !== null)
  const averageAccuracy = accuracyValues.length
    ? Math.round(accuracyValues.reduce((sum, value) => sum + value, 0) / accuracyValues.length)
    : null
  const averageEarnings = state.totalGames ? Math.round(state.totalPoints / state.totalGames) : null
  const titleProgress = state.totalGames ? dailyTitleProgress(state.bestScore) : null

  const accountingEntries = [
    { label: 'Odigrane igre', value: state.totalGames.toLocaleString('hr-HR'), icon: Gamepad2 },
    { label: 'Trenutni niz', value: formatCroatianDayCount(state.currentStreak), icon: Flame },
    { label: 'Najbolji niz', value: formatCroatianDayCount(state.bestStreak), icon: Trophy },
    { label: 'Prosječna virtualna zarada', value: formatEarnings(averageEarnings), icon: BookOpen },
    { label: 'Najbolja virtualna zarada', value: state.totalGames ? formatPrice(state.bestScore) : '—', icon: Award },
    { label: 'Prosječna točnost', value: averageAccuracy === null ? '—' : `${averageAccuracy}%`, icon: Target },
    { label: 'Točne procjene', value: state.exactGuesses.toLocaleString('hr-HR'), icon: CheckCircle2 },
  ]

  return (
    <main className="ledger-scene">
      {error && (
        <div className="ledger-error" role="alert">
          <p>{error}</p>
          <button type="button" onClick={onRetry}>Pokušaj ponovno</button>
        </div>
      )}
      <section className="ledger-book" aria-label="Otvorena knjiga CIFRA statistike">
        <article className="ledger-page ledger-overview-page" aria-labelledby="ledger-overview-heading">
          <div className="ledger-page-topline">
            <span>KNJIGA STATISTIKE</span>
            <span aria-label="Stranica 1">01</span>
          </div>
          <h1 id="ledger-overview-heading">Pregled kupca</h1>
          <p className="ledger-page-caption">Osobna evidencija dnevnih kupovina</p>

          <div className="ledger-owner">
            <span>VLASNIK EVIDENCIJE</span>
            <strong>{displayName ?? (isGuest ? 'Gost' : 'Korisničko ime nije postavljeno')}</strong>
            <div className="ledger-owner-title">
              <Award size={17} aria-hidden="true" />
              <span>{highestTitle?.name ?? 'Još nema osvojene titule'}</span>
            </div>
          </div>

          <section className="ledger-lifetime" aria-label="Ukupna virtualna zarada">
            <span>UKUPNA VIRTUALNA ZARADA</span>
            <strong>{loading ? '—' : formatPrice(state.totalPoints)}</strong>
            <small>Virtualni iznos za igru</small>
          </section>

          {state.totalGames === 0 && !loading ? (
            <section className="ledger-empty-note" aria-labelledby="ledger-empty-heading">
              <BookOpen size={22} aria-hidden="true" />
              <h2 id="ledger-empty-heading">Tvoja knjiga još nema zapisa.</h2>
              <p>Odigraj prvu dnevnu kupovinu i započni svoju evidenciju.</p>
              <Link to="/" className="ledger-text-link">Vrati se u trgovinu</Link>
            </section>
          ) : (
            <dl className="ledger-entries" aria-label="Statistički zapisi">
              {accountingEntries.map(({ label, value, icon: Icon }) => (
                <div className="ledger-entry" key={label}>
                  <dt><Icon size={15} aria-hidden="true" />{label}</dt>
                  <dd>{loading ? '—' : value}</dd>
                </div>
              ))}
            </dl>
          )}

          {isGuest && state.totalGames > 0 && (
            <div className="ledger-guest-invitation">
              <span>Sačuvaj svoju evidenciju i nastavi na drugom uređaju.</span>
              <button type="button" onClick={onRegister}>Registriraj se</button>
            </div>
          )}
          <span className="ledger-page-number" aria-hidden="true">1</span>
        </article>

        <article className="ledger-page ledger-history-page" aria-labelledby="ledger-history-heading">
          <div className="ledger-page-topline">
            <span>EVIDENCIJA DNEVNIH IZNOSA</span>
            <span aria-label="Stranica 2">02</span>
          </div>
          <h2 id="ledger-history-heading">Pregled dnevne zarade</h2>
          <p className="ledger-page-caption">Posljednjih 30 dana · vrijeme Europe/Zagreb</p>

          <div className="ledger-chart-heading">
            <span>Virtualna zarada po danu</span>
            <strong>LJESTVICA 0 – {formatPrice(MAX_DAILY_EARNINGS)}</strong>
          </div>
          {!hasRecentHistory && !loading && (
            <p className="ledger-no-results">Još nema dovršenih kupovina za prikaz.</p>
          )}
          <div className="ledger-scale" aria-hidden="true">
            <span>{formatPrice(MAX_DAILY_EARNINGS)}</span>
            <span>{formatPrice(MAX_DAILY_EARNINGS / 2)}</span>
            <span>0 €</span>
          </div>
          <div className="ledger-chart" role="group" aria-label="Dnevna zarada za posljednjih 30 kalendarskih dana">
            {days.map(day => {
              const label = `${formatCroatianDate(day.date)}: ${day.score !== null
                ? `dovršena kupovina, ${formatPrice(day.score)} virtualne zarade`
                : 'nije bilo dovršene kupovine'}`
              return (
                <button
                  aria-label={label}
                  aria-pressed={selectedDay?.date === day.date}
                  className={`ledger-chart-day${day.score !== null ? ' is-played' : ''}${day.score === 0 ? ' is-zero' : ''}${selectedDay?.date === day.date ? ' is-selected' : ''}`}
                  key={day.date}
                  onClick={() => setSelectedDate(day.date)}
                  title={label}
                  type="button"
                >
                  <span className="ledger-bar-track">
                    {day.score !== null && day.score > 0
                      ? <i style={{ height: `${Math.min(100, day.score / MAX_DAILY_EARNINGS * 100)}%` }} />
                      : day.score === 0 ? <i className="ledger-zero-mark" /> : null}
                  </span>
                  <span className="ledger-chart-date">{shortDate(day.date)}</span>
                </button>
              )
            })}
          </div>
          <p className="ledger-selected-day" role="status">
            {!selectedDay
              ? 'Odaberi dan za prikaz.'
              : selectedDay.score === null
                ? `${formatCroatianDate(selectedDay.date)} · Nema dovršene kupovine.`
                : `${formatCroatianDate(selectedDay.date)} · Dovršena kupovina · ${formatPrice(selectedDay.score)}`}
          </p>

          <section className="ledger-title-progress" aria-labelledby="ledger-title-progress-heading">
            <div className="ledger-progress-heading">
              <div>
                <span>NAPREDAK PREMA TITULI</span>
                <h3 id="ledger-title-progress-heading">{loading ? 'Učitavamo podatke' : highestTitle?.name ?? 'Još nema osvojene titule'}</h3>
              </div>
              {!loading && titleProgress?.next
                ? <strong>{Math.round(titleProgress.percentToNext ?? 0)}%</strong>
                : !loading && state.totalGames > 0 ? <strong>Maksimum</strong> : null}
            </div>
            {loading ? (
              <p role="status">Učitavamo napredak titula s CIFRA poslužitelja.</p>
            ) : titleProgress?.next ? (
              <>
                <div
                  className="ledger-progress-track"
                  role="progressbar"
                  aria-label={`Napredak prema tituli ${titleProgress.next.name}`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(titleProgress.percentToNext ?? 0)}
                >
                  <span style={{ width: `${titleProgress.percentToNext ?? 0}%` }} />
                </div>
                <p>Još {formatPrice(titleProgress.remaining ?? 0)} do titule {titleProgress.next.name}</p>
              </>
            ) : state.totalGames > 0 ? (
              <p>Najviša titula je dosegnuta.</p>
            ) : (
              <p>Titula se dodjeljuje nakon prve dovršene kupovine.</p>
            )}
            <small>Titula se određuje prema najboljoj dnevnoj zaradi, ne ukupnoj zaradi.</small>
          </section>
          <span className="ledger-page-number" aria-hidden="true">2</span>
        </article>
      </section>
    </main>
  )
}
