import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Award, Check, Package, Printer, ShoppingBasket, Timer } from 'lucide-react'
import { formatCroatianDate, formatPrice, TIMED_QUESTION_DURATION_MS, type TimedDailyProgress, type TimedQuestion } from '../lib/game'
import { calculatePercentageError, summarizeTimedResult, type CheckoutRewardIntensity, walletFillLevel } from '../lib/checkout'
import type { DailyTitleProgress } from '../lib/titles'
import './CheckoutExperience.css'

export function DailyTitlePlaque({ progress, animateCelebration }: { progress: DailyTitleProgress; animateCelebration: boolean }) {
  const { earned, next, percentToNext, remaining } = progress

  return (
    <section
      aria-label={`Današnja titula: ${earned.name}`}
      className={`daily-title-plaque title-style-${earned.style}${animateCelebration ? ' daily-title-plaque-celebrating' : ''}`}
      data-title-style={earned.style}
    >
      <div className="daily-title-plaque-inner">
        <span className="daily-title-kicker">DANAŠNJA TITULA</span>
        <Award className="daily-title-icon" aria-hidden="true" />
        <h2>{earned.name}</h2>
        <p className="daily-title-description">{earned.description}</p>
        {next && percentToNext !== null && remaining !== null
          ? <div className="daily-title-progress">
            <div className="daily-title-progress-heading">
              <span>Napredak prema sljedećoj tituli</span>
              <strong>{percentToNext.toLocaleString('hr-HR', { maximumFractionDigits: 1 })}%</strong>
            </div>
            <div
              aria-label={`Napredak prema tituli ${next.name}`}
              aria-valuemax={100}
              aria-valuemin={0}
              aria-valuenow={percentToNext}
              className="daily-title-progress-track"
              role="progressbar"
            >
              <span style={{ width: `${percentToNext}%` }} />
            </div>
            <p className="daily-title-next">Još {remaining.toLocaleString('hr-HR')} € do titule {next.name}</p>
            <p className="daily-title-future">Cilj za budući izazov — današnja kupovina je završena.</p>
          </div>
          : <p className="daily-title-perfect-note">Maksimalna titula dosegnuta — novi cilj stiže sa sljedećim izazovom.</p>}
      </div>
    </section>
  )
}

interface ResultClipboardProps {
  progress: TimedDailyProgress
  titleProgress: DailyTitleProgress
  currentStreak: number
  bestStreak: number
  animateCelebration: boolean
}

export function ResultClipboard({
  progress,
  titleProgress,
  currentStreak,
  bestStreak,
  animateCelebration,
}: ResultClipboardProps) {
  const summary = summarizeTimedResult(progress.questions)
  const { earned, next, percentToNext, remaining } = titleProgress

  return (
    <section className={`result-clipboard${animateCelebration ? ' result-clipboard-celebrating' : ''}`} aria-label="Dnevna evidencija kupca">
      <div className="clipboard-clip" aria-hidden="true"><i /></div>
      <article className="clipboard-paper">
        <h2>DNEVNA EVIDENCIJA KUPCA</h2>
        <section className="clipboard-title-section">
          <span>DANAŠNJA TITULA</span>
          <div className="clipboard-earned-title">
            <Award aria-hidden="true" />
            <strong>{earned.name}</strong>
          </div>
          <p>{earned.description}</p>
        </section>
        <section className="clipboard-progress-section">
          <h3>Napredak prema sljedećoj tituli</h3>
          {next && percentToNext !== null && remaining !== null ? (
            <>
              <div className="clipboard-progress-heading">
                <strong>{percentToNext.toLocaleString('hr-HR', { maximumFractionDigits: 1 })}%</strong>
              </div>
              <div
                className="clipboard-progress-track"
                role="progressbar"
                aria-label={`Napredak prema tituli ${next.name}`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percentToNext}
              ><span style={{ width: `${percentToNext}%` }} /></div>
              <p>Još {remaining.toLocaleString('hr-HR')} € do titule {next.name}</p>
              <small>Cilj za budući izazov — današnja kupovina je završena.</small>
            </>
          ) : (
            <p>Maksimalna titula dosegnuta — novi cilj stiže sa sljedećim izazovom.</p>
          )}
        </section>
        <section className="clipboard-performance">
          <h3>Učinak kupovine</h3>
          <dl>
            <div><dt>Točne procjene.</dt><dd>{summary.exactGuesses} / {progress.questions.length}</dd></div>
            <div><dt>Ostvareno od maksimuma.</dt><dd>{summary.maximumEarningsPercent.toLocaleString('hr-HR', { maximumFractionDigits: 1 })}%</dd></div>
            <div><dt>Prosječna pogreška.</dt><dd>{summary.averagePercentageError === null ? '—' : `${summary.averagePercentageError.toLocaleString('hr-HR', { maximumFractionDigits: 1 })}%`}</dd></div>
            <div><dt>Trenutni niz.</dt><dd>{`${currentStreak} ${currentStreak === 1 ? 'dan' : 'dana'}`}</dd></div>
            <div><dt>Najbolji niz.</dt><dd>{`${bestStreak} ${bestStreak === 1 ? 'dan' : 'dana'}`}</dd></div>
          </dl>
        </section>
        <div className="clipboard-stamp" aria-label="Kupovina evidentirana">KUPOVINA EVIDENTIRANA</div>
      </article>
    </section>
  )
}

interface CustomerDisplayProps {
  question: TimedQuestion
  seconds: number
  remaining: number
  timerTone: 'safe' | 'warning' | 'urgent'
}

export function CustomerDisplay({ question, seconds, remaining, timerTone }: CustomerDisplayProps) {
  const resolved = question.outcome !== 'active'

  return (
    <section className={`customer-display customer-display-${timerTone}`} aria-label="Zaslon za kupca">
      <div className="customer-display-topline">
        <span className="display-brand">CIFRA <i /> BLAGAJNA 05</span>
        <span className="display-position">ARTIKL {question.position} / 5</span>
      </div>
      <p className="customer-display-question">{question.question}</p>
      <div className="customer-display-footer">
        <div className="display-countdown">
          <Timer size={15} aria-hidden="true" />
          <span>{resolved ? (question.outcome === 'timed_out' ? 'VRIJEME ISTEKLO' : 'ODGOVOR ZABILJEŽEN') : 'PREOSTALO'}</span>
          <strong aria-live="polite">{resolved ? '—' : `${seconds}s`}</strong>
        </div>
        <div
          className="display-progress"
          role="progressbar"
          aria-label="Preostalo vrijeme za odgovor"
          aria-valuemin={0}
          aria-valuemax={20}
          aria-valuenow={resolved ? 0 : Math.min(20, seconds)}
        >
          <i style={{ width: `${resolved ? 0 : Math.max(0, Math.min(100, remaining / TIMED_QUESTION_DURATION_MS * 100))}%` }} />
        </div>
      </div>
    </section>
  )
}

interface ShoppingBasketProps {
  position: number
  completedCount: number
}

export function ShoppingBasketSummary({ position, completedCount }: ShoppingBasketProps) {
  const previousCount = useRef(completedCount)
  const [scannedPosition, setScannedPosition] = useState(0)

  useEffect(() => {
    if (completedCount > previousCount.current) {
      setScannedPosition(completedCount)
      const timeout = window.setTimeout(() => setScannedPosition(0), 650)
      previousCount.current = completedCount
      return () => window.clearTimeout(timeout)
    }
    previousCount.current = completedCount
  }, [completedCount])

  const items = Array.from({ length: 5 }, (_, index) => {
    const itemPosition = index + 1
    const completed = itemPosition <= completedCount
    const current = itemPosition === position && !completed
    return { itemPosition, completed, current }
  })

  return (
    <aside className="checkout-basket" aria-label="Košarica">
      <div className="checkout-side-heading">
        <ShoppingBasket size={19} aria-hidden="true" />
        <div><span>KOŠARICA</span><strong>{5 - completedCount} <small>preostalo artikala</small></strong></div>
      </div>
      <div className="basket-mobile-count" role="list" aria-label="Napredak artikala">
        {items.map(item => (
          <span
            aria-label={`Artikl ${item.itemPosition}: ${item.completed ? 'skeniran' : item.current ? 'trenutni' : 'na čekanju'}`}
            className={item.completed ? 'is-complete' : item.current ? 'is-current' : ''}
            key={item.itemPosition}
            role="listitem"
          />
        ))}
      </div>
      <ol className="basket-items" aria-label={`${completedCount} od 5 artikala obrađeno`}>
        {items.map(item => (
          <li
            className={`basket-item${item.completed ? ' basket-item-complete' : ''}${item.current ? ' basket-item-current' : ''}${item.completed && item.itemPosition === scannedPosition ? ' basket-item-scanned' : ''}`}
            key={item.itemPosition}
          >
            <span className="basket-item-icon">{item.completed ? <Check size={14} /> : <Package size={13} />}</span>
            <span className="basket-item-copy">
              <strong>Artikl {item.itemPosition}</strong>
              <small>{item.completed ? 'Skenirano' : item.current ? 'Na blagajni' : 'U košarici'}</small>
            </span>
            <span className="basket-item-state" aria-hidden="true">{item.completed ? '✓' : item.current ? '●' : '· · ·'}</span>
          </li>
        ))}
      </ol>
    </aside>
  )
}

interface ReceiptPrinterProps {
  receipt?: ReactNode
  nextAction?: { label: string; onClick: () => void }
  pending?: boolean
  outcome: 'active' | 'answered' | 'timed_out'
  error?: string
}

export function ReceiptPrinter({ receipt, nextAction, pending = false, outcome, error = '' }: ReceiptPrinterProps) {
  return (
    <aside
      aria-label="Pisač računa"
      aria-live={receipt ? 'polite' : undefined}
      className={`checkout-receipt-printer${receipt ? ' has-receipt' : ''}`}
      data-outcome={outcome}
    >
      {receipt && <div className="receipt-printer-paper">{receipt}</div>}
      <div className="receipt-printer-device" aria-hidden="true">
        <div className="receipt-printer-brand"><Printer size={16} /><span>CIFRA <small>TERMALNI PISAČ</small></span></div>
        <span className="receipt-printer-slot" />
        <span className="receipt-printer-ready"><i /> ISPIS</span>
      </div>
      {nextAction && <button
        className="receipt-printer-next"
        disabled={pending}
        onClick={nextAction.onClick}
        type="button"
      >
        {pending ? 'SPREMAM…' : nextAction.label}
      </button>}
      {error && <p className="error receipt-printer-error" role="alert">{error}</p>}
    </aside>
  )
}

interface VirtualWalletProps {
  total: number
  rewardAmount: number
  rewardSequence: number
  rewardFromTotal: number
  rewardTotal: number
  rewardIntensity: CheckoutRewardIntensity
  pending: boolean
}

export function VirtualWallet({
  total,
  rewardAmount,
  rewardSequence,
  rewardFromTotal,
  rewardTotal,
  rewardIntensity,
  pending,
}: VirtualWalletProps) {
  const [displayTotal, setDisplayTotal] = useState(total)
  const previousRewardSequence = useRef(rewardSequence)
  const displayedTotal = useRef(total)
  const previousTotalProp = useRef(total)
  const animationFrame = useRef<number | null>(null)

  useEffect(() => {
    const scheduleDisplay = (value: number) => {
      displayedTotal.current = value
      animationFrame.current = window.requestAnimationFrame(() => {
        animationFrame.current = null
        setDisplayTotal(value)
      })
    }
    const totalChanged = previousTotalProp.current !== total
    previousTotalProp.current = total

    if (rewardSequence !== previousRewardSequence.current) {
      if (animationFrame.current !== null) window.cancelAnimationFrame(animationFrame.current)
      animationFrame.current = null
      previousRewardSequence.current = rewardSequence
      if (rewardAmount <= 0) {
        if (!pending) scheduleDisplay(total)
        return
      }

      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      if (reducedMotion) {
        scheduleDisplay(rewardTotal)
        return
      }

      displayedTotal.current = rewardFromTotal
      const startedAt = performance.now()
      const duration = 800
      const update = (now: number) => {
        const progress = Math.min(1, (now - startedAt) / duration)
        const eased = 1 - Math.pow(1 - progress, 3)
        const nextTotal = Math.round(rewardFromTotal + (rewardTotal - rewardFromTotal) * eased)
        displayedTotal.current = nextTotal
        setDisplayTotal(nextTotal)
        if (progress < 1) {
          animationFrame.current = window.requestAnimationFrame(update)
        } else {
          animationFrame.current = null
          displayedTotal.current = rewardTotal
          setDisplayTotal(rewardTotal)
        }
      }
      animationFrame.current = window.requestAnimationFrame(update)
      return
    }

    if (animationFrame.current !== null) {
      if (totalChanged) {
        window.cancelAnimationFrame(animationFrame.current)
        animationFrame.current = null
        if (!pending) scheduleDisplay(total)
      }
      return
    }

    if (!pending && displayedTotal.current !== total) scheduleDisplay(total)
  }, [pending, rewardAmount, rewardFromTotal, rewardIntensity, rewardSequence, rewardTotal, total])

  useEffect(() => () => {
    if (animationFrame.current !== null) window.cancelAnimationFrame(animationFrame.current)
  }, [])

  const rewardActive = rewardAmount > 0 && rewardSequence > 0
  const fillLevel = walletFillLevel(displayTotal)
  const newBanknotes = rewardActive
    ? Math.max(0, walletFillLevel(rewardTotal) - walletFillLevel(rewardFromTotal))
    : 0
  const coinCount = fillLevel === 0 ? 0 : fillLevel >= 4 ? 3 : fillLevel >= 2 ? 2 : 1

  return (
    <aside
      className={`checkout-wallet wallet-fill-${fillLevel}${rewardActive ? ` wallet-reward-active wallet-reward-${rewardIntensity}` : ''}${fillLevel === 5 && rewardActive ? ' wallet-full-celebration' : ''}`}
      data-fill-level={fillLevel}
      aria-label={`Virtualni iznos za igru: ${formatPrice(displayTotal)}. Nije stvarni novac.`}
    >
      <div className="wallet-cash-stack" aria-hidden="true">
        {Array.from({ length: 5 }, (_, index) => (
          <span
            className={`wallet-banknote wallet-banknote-${index + 1}${newBanknotes > 0 && index >= fillLevel - newBanknotes ? ' is-new' : ''}`}
            key={index}
          ><i /></span>
        ))}
      </div>
      <span className="wallet-open-mouth" aria-hidden="true" />
      <span className="wallet-pocket" aria-hidden="true" />
      <span className="wallet-flap" aria-hidden="true"><i className="wallet-snap" /></span>
      {coinCount > 0 && (
        <span className="wallet-coins" aria-hidden="true">
          {Array.from({ length: coinCount }, (_, index) => <i className={`wallet-coin wallet-coin-${index + 1}`} key={index} />)}
        </span>
      )}
      <strong className="wallet-total"><span>{formatPrice(displayTotal)}</span></strong>
      {rewardActive && (
        <span className="wallet-reward-effects" key={rewardSequence} aria-hidden="true">
          <span className="wallet-reward-label">+{formatPrice(rewardAmount)}</span>
          <i className="wallet-flying-money wallet-flying-money-one">€</i>
          <i className="wallet-flying-money wallet-flying-money-two">€</i>
          <i className="wallet-flying-money wallet-flying-money-three">€</i>
        </span>
      )}
    </aside>
  )
}

interface CheckoutReceiptProps {
  question: TimedQuestion
  date: string
  customerLabel?: string
  animate: boolean
  printSequence: number
}

export function CheckoutReceipt({ question, date, customerLabel = 'Gost', animate, printSequence }: CheckoutReceiptProps) {
  const answered = question.outcome === 'answered'
  const actualPrice = question.actualPrice
  const guess = answered ? question.guess : null
  const difference = guess !== null && actualPrice !== null ? Math.abs(guess - actualPrice) : null
  const percentageError = calculatePercentageError(guess, actualPrice)
  const [year, month, day] = date.split('-')
  const receiptDate = `${day}.${month}.${year}.`
  const sourceUrl = verifiedSourceUrl(question.sourceUrl)

  return (
    <article
      className={`checkout-receipt${answered ? '' : ' checkout-receipt-timeout'}${animate ? ' checkout-receipt-printing' : ''}`}
      data-print-sequence={animate ? printSequence : undefined}
      aria-labelledby="receipt-title"
    >
      <div className="receipt-content">
        <header className="receipt-header">
          <strong className="receipt-brand">CIFRA</strong>
          <span>Dnevna kupovina</span>
        </header>
        <dl className="receipt-meta">
          <div><dt>Datum</dt><dd>{receiptDate}</dd></div>
          <div><dt>Blagajna</dt><dd>05</dd></div>
          <div><dt>Račun</dt><dd>{String(question.position).padStart(2, '0')}/05</dd></div>
          <div><dt>Kupac</dt><dd>{customerLabel}</dd></div>
        </dl>

        {!answered && <p className="receipt-status receipt-status-timeout">Vrijeme isteklo</p>}
        <h2 id="receipt-title">{question.itemName}</h2>
        <dl className="receipt-lines">
          {answered && guess !== null && <div><dt>Procjena</dt><dd>{formatPrice(guess)}</dd></div>}
          <div><dt>Stvarna cijena</dt><dd>{actualPrice === null ? '—' : formatPrice(actualPrice)}</dd></div>
          {answered && difference !== null && <div><dt>Razlika</dt><dd>{formatPrice(difference)}</dd></div>}
          {answered && percentageError !== null && <div><dt>Pogreška %</dt><dd>{`${percentageError.toLocaleString('hr-HR', { maximumFractionDigits: 1 })}%`}</dd></div>}
        </dl>
        <div className="receipt-earnings">
          <span>Virtualna zarada</span>
          <strong>{formatPrice(question.score ?? 0)}</strong>
        </div>
        {question.sourceName && <p className="receipt-source">
          Izvor: {question.sourceName}
          {sourceUrl && <> · <a href={sourceUrl} rel="noopener noreferrer" target="_blank">provjeri cijenu</a></>}
        </p>}
        <div className="receipt-barcode" aria-hidden="true" />
        <p className="receipt-thanks">Hvala na kupovini!</p>
        <p className="receipt-disclaimer">Račun za igru — nije fiskalni račun.</p>
      </div>
    </article>
  )
}

interface FinalCheckoutReceiptProps {
  progress: TimedDailyProgress
  customerLabel: string
  animate: boolean
  onAnimationEnd: () => void
}

export function FinalCheckoutReceipt({
  progress,
  customerLabel,
  animate,
  onAnimationEnd,
}: FinalCheckoutReceiptProps) {
  const questions = progress.questions.slice().sort((first, second) => first.position - second.position)
  const summary = summarizeTimedResult(questions)

  return (
    <article
      className={`final-receipt${animate ? ' final-receipt-arriving' : ''}`}
      aria-labelledby="final-receipt-title"
      onAnimationEnd={onAnimationEnd}
    >
      <div className="receipt-content">
        <header className="receipt-header final-receipt-header">
          <strong className="receipt-brand">CIFRA</strong>
          <h2 id="final-receipt-title">Završni račun</h2>
          {progress.isDemo && <span className="final-receipt-demo">Demo cijene — ilustrativne</span>}
        </header>
        <dl className="receipt-meta final-receipt-meta">
          <div><dt>Datum</dt><dd>{formatCroatianDate(progress.date)}</dd></div>
          <div><dt>Blagajna</dt><dd>05</dd></div>
          <div><dt>Kupac</dt><dd>{customerLabel}</dd></div>
          <div><dt>Artikala</dt><dd>{String(questions.length).padStart(2, '0')}</dd></div>
        </dl>

        <ol className="final-receipt-items">
          {questions.map(question => (
            <li className="final-receipt-item" key={question.questionId}>
              <div className="final-receipt-item-heading">
                <span>{String(question.position).padStart(2, '0')} · {question.itemName}</span>
              </div>
              <dl className="final-receipt-prices">
                <div>
                  <dt>Tvoja procjena</dt>
                  <dd>{question.outcome === 'timed_out' ? 'Vrijeme isteklo' : question.guess === null ? '—' : formatPrice(question.guess)}</dd>
                </div>
                <div><dt>Stvarna cijena</dt><dd>{question.actualPrice === null ? '—' : formatPrice(question.actualPrice)}</dd></div>
                <div className="final-receipt-item-earnings"><dt>Zarada</dt><dd>{formatPrice(question.score ?? 0)}</dd></div>
              </dl>
              {question.sourceName && <p className="final-receipt-source">
                Izvor: {question.sourceName}
                {verifiedSourceUrl(question.sourceUrl) && <> · <a href={verifiedSourceUrl(question.sourceUrl) ?? undefined} rel="noopener noreferrer" target="_blank">provjeri cijenu</a></>}
              </p>}
            </li>
          ))}
        </ol>

        <dl className="final-receipt-summary">
          <div className="final-receipt-total"><dt>Ukupna virtualna zarada</dt><dd>{formatPrice(summary.totalEarnings)}</dd></div>
        </dl>

        <div className="receipt-barcode final-receipt-barcode" aria-hidden="true" />
        <p className="receipt-thanks final-receipt-thanks">Hvala na kupovini!</p>
        <p className="final-receipt-tomorrow">Vidimo se sutra!</p>
        <p className="receipt-disclaimer">Račun za igru — nije fiskalni račun.</p>
      </div>
    </article>
  )
}

function verifiedSourceUrl(value: string | null | undefined) {
  return value && /^https?:\/\//i.test(value) ? value : null
}
