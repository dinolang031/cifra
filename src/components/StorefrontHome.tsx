import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { formatPrice, homeChallengePresentation, mapSourcePointToViewport, type AppState } from '../lib/game'
import { unlockAudio } from '../lib/audio'
import type { StorefrontLockState } from '../lib/cloud'

interface StorefrontHomeProps {
  state: AppState
  onStart: () => Promise<'game' | 'result' | false>
  cloudNotice: string
  challengeLoading: boolean
  challengeLocked: boolean
  canStart: boolean
  serverDemo: boolean | undefined
  completedResultConfirmed: boolean
  completedEarnings: number | null
  lockState?: StorefrontLockState
  signedIn?: boolean
  onAccount?: () => void
  onEnterStore: () => void
}

interface DoorBounds {
  left: number
  top: number
  width: number
  height: number
}

const DESKTOP_ART = { width: 1792, height: 977 }
const MOBILE_ART = { width: 768, height: 1344 }
const DESKTOP_PLAQUE = { x: 786, y: 419, width: 117, height: 72, centerX: 844.5, centerY: 455 }
const MOBILE_PLAQUE = { x: 337, y: 595, width: 94, height: 61, centerX: 384, centerY: 625.5 }
const DESKTOP_DOOR = { x: 690, y: 286, width: 316, height: 520 }
const MOBILE_DOOR = { x: 232, y: 377, width: 300, height: 714 }
const DESKTOP_RESULT_NOTICE = { x: 759, y: 514, width: 174, height: 184 }
const MOBILE_RESULT_NOTICE = { x: 278, y: 666, width: 212, height: 220 }

export function StorefrontHome({
  state,
  onStart,
  cloudNotice,
  challengeLoading,
  challengeLocked,
  canStart,
  serverDemo,
  completedResultConfirmed,
  completedEarnings,
  lockState = null,
  signedIn = false,
  onAccount,
  onEnterStore,
}: StorefrontHomeProps) {
  const navigate = useNavigate()
  const [doorOpen, setDoorOpen] = useState(false)
  const [entryPending, setEntryPending] = useState(false)
  const [mobileArt, setMobileArt] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia('(max-width: 900px)').matches)
  const [doorBounds, setDoorBounds] = useState<DoorBounds | null>(null)
  const sceneRef = useRef<HTMLDivElement>(null)
  const presentation = homeChallengePresentation(serverDemo, challengeLocked, canStart)
  const today = state.daily
  const timed = today.date === state.timedDaily?.date ? state.timedDaily : null
  const hasCompletedProgress = presentation.canShowAttemptDetails && (timed?.completed ?? false)
  const completed = completedResultConfirmed && hasCompletedProgress && completedEarnings !== null
  const started = presentation.canShowAttemptDetails && Boolean(timed?.questions.length)
  const completedQuestions = presentation.canShowAttemptDetails
    ? timed?.questions.filter(question => question.outcome !== 'active').length ?? 0
    : 0
  const connectionUnavailable = Boolean(cloudNotice && !canStart && !challengeLoading && !challengeLocked && !completed)
  const available = canStart && !challengeLoading && !challengeLocked && !connectionUnavailable && !hasCompletedProgress
  const showDoorOpen = doorOpen && available
  const visualStatus = available ? 'OTVORENO' : 'ZATVORENO'
  const accessibleStatus = challengeLoading || entryPending
    ? 'Provjeravamo dostupnost izazova.'
    : challengeLocked
    ? 'REZERVIRANO. Današnji pokušaj je povezan s drugim računom.'
      : connectionUnavailable
      ? `VEZA PREKINUTA. ${cloudNotice}`
        : completed
          ? 'Današnja kupovina je završena. Vrata ostaju zatvorena.'
          : available
            ? 'Izazov je dostupan.'
            : 'Trenutačno nema dostupnog izazova.'
  const actionLabel = started ? 'Nastavi kupovinu' : 'Uđi u trgovinu'
  const debugPlaque = import.meta.env.DEV
    && typeof window !== 'undefined'
    && new URLSearchParams(window.location.search).has('debugPlaque')

  useEffect(() => {
    const scene = sceneRef.current
    if (!scene) return

    const updateLayout = () => {
      const bounds = scene.getBoundingClientRect()
      const mobile = window.matchMedia('(max-width: 900px)').matches
      setMobileArt(mobile)
      const art = mobile ? MOBILE_ART : DESKTOP_ART
      const door = mobile ? MOBILE_DOOR : DESKTOP_DOOR
      const mappedTopLeft = mapSourcePointToViewport(
        bounds.width, bounds.height, art.width, art.height, door.x, door.y,
        0.5, 0, mobile ? 'contain' : 'cover',
      )
      const mappedBottomRight = mapSourcePointToViewport(
        bounds.width, bounds.height, art.width, art.height,
        door.x + door.width, door.y + door.height,
        0.5, 0, mobile ? 'contain' : 'cover',
      )
      setDoorBounds({
        left: mappedTopLeft.x,
        top: mappedTopLeft.y,
        width: mappedBottomRight.x - mappedTopLeft.x,
        height: mappedBottomRight.y - mappedTopLeft.y,
      })
    }

    updateLayout()
    const observer = new ResizeObserver(updateLayout)
    observer.observe(scene)
    window.addEventListener('resize', updateLayout)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', updateLayout)
    }
  }, [])

  useEffect(() => {
    if (available) return
    const frame = window.requestAnimationFrame(() => setDoorOpen(false))
    return () => window.cancelAnimationFrame(frame)
  }, [available])

  const enter = async () => {
    if (!available || completed || entryPending) return

    unlockAudio()
    const isTouchLayout = window.matchMedia('(max-width: 900px)').matches
    if (isTouchLayout) setDoorOpen(true)
    setEntryPending(true)
    try {
      const destination = await onStart()
      if (destination === 'game') {
        onEnterStore()
        navigate('/igra')
      } else if (destination === 'result') {
        navigate('/rezultat')
      } else if (isTouchLayout) {
        setDoorOpen(false)
      }
    } finally {
      setEntryPending(false)
    }
  }

  const art = mobileArt ? MOBILE_ART : DESKTOP_ART
  const plaque = mobileArt ? MOBILE_PLAQUE : DESKTOP_PLAQUE
  const resultNotice = mobileArt ? MOBILE_RESULT_NOTICE : DESKTOP_RESULT_NOTICE

  return (
    <main className="home storefront-home">
      <h1 className="visually-hidden">CIFRA — trgovina svakodnevnih izazova</h1>
      <section className="store-scene" aria-label="Vanjski izgled trgovine CIFRA">
        <div ref={sceneRef} className={`store-scene-artwork${showDoorOpen ? ' is-door-open' : ''}`}>
          <picture className="store-scene-picture">
            <source media="(max-width: 900px)" srcSet="/scenes/optimized/store-mobile-closed.jpg" />
            <img className="store-scene-image" src="/scenes/optimized/store-desktop-closed.jpg" alt="" aria-hidden="true" fetchPriority="high" decoding="async" />
          </picture>
          <picture className={`store-open-picture${showDoorOpen ? ' is-visible' : ''}`} aria-hidden="true">
            <source media="(max-width: 900px)" srcSet="/scenes/optimized/store-mobile-open.jpg" />
            <img className="store-open-image" src="/scenes/optimized/store-desktop-open.jpg" alt="" decoding="async" />
          </picture>
          <div className="store-scene-shade" aria-hidden="true" />
          {!showDoorOpen && (
            <svg
              aria-hidden="true"
              className="store-artwork-overlay"
              preserveAspectRatio={mobileArt ? 'xMidYMin meet' : 'xMidYMid slice'}
              viewBox={`0 0 ${art.width} ${art.height}`}
            >
              <text
                className={available ? 'store-sign-open' : 'store-sign-closed'}
                dominantBaseline="central"
                fontSize={plaque.width * 0.24}
                fontWeight="900"
                lengthAdjust="spacingAndGlyphs"
                textLength={plaque.width * 0.88}
                textAnchor="middle"
                x={plaque.centerX}
                y={plaque.centerY}
              >
                {visualStatus}
              </text>
              {debugPlaque && (
                <g className="store-plaque-debug">
                  <rect x={plaque.x} y={plaque.y} width={plaque.width} height={plaque.height} />
                  <line x1={plaque.centerX - 18} x2={plaque.centerX + 18} y1={plaque.centerY} y2={plaque.centerY} />
                  <line x1={plaque.centerX} x2={plaque.centerX} y1={plaque.centerY - 18} y2={plaque.centerY + 18} />
                  <circle cx={plaque.centerX} cy={plaque.centerY} r="4" />
                </g>
              )}
              {challengeLocked && !completed && lockState && (
                <foreignObject
                  className="store-completed-notice-object"
                  height={resultNotice.height}
                  width={resultNotice.width}
                  x={resultNotice.x}
                  y={resultNotice.y}
                >
                  <div>
                    <button
                      aria-label={
                        lockState === 'completed-other'
                          ? 'Današnja kupovina je završena. Prijavi se na svoj račun za pregled današnjeg rezultata.'
                          : lockState === 'unfinished-other'
                            ? 'Današnja kupovina je započeta. Prijavi se na račun kojim si započeo kupovinu.'
                            : 'Današnja kupovina povezana je s drugim računom. Prijavi se na svoj račun za nastavak.'
                      }
                      className="store-completed-notice"
                      onClick={() => onAccount?.()}
                      type="button"
                    >
                      {lockState === 'completed-other' ? (
                        <>
                          <span className="store-notice-heading">Današnja kupovina je završena!</span>
                          <span className="store-notice-label">Prijavi se na svoj račun kako bi pogledao današnji rezultat.</span>
                          {!signedIn && <span className="store-notice-action">Prijavi se</span>}
                          <span className="store-notice-tomorrow">Vidimo se sutra!</span>
                        </>
                      ) : lockState === 'unfinished-other' ? (
                        <>
                          <span className="store-notice-heading">Današnja kupovina je započeta.</span>
                          <span className="store-notice-label">Prijavi se na račun kojim si započeo kupovinu.</span>
                          <span className="store-notice-action">Nastavi nakon prijave</span>
                        </>
                      ) : (
                        <>
                          <span className="store-notice-heading">Današnja kupovina povezana je s drugim računom.</span>
                          <span className="store-notice-label">Prijavi se na svoj račun za nastavak.</span>
                        </>
                      )}
                    </button>
                  </div>
                </foreignObject>
              )}
              {completed && (
                <foreignObject
                  className="store-completed-notice-object"
                  height={resultNotice.height}
                  width={resultNotice.width}
                  x={resultNotice.x}
                  y={resultNotice.y}
                >
                  <div>
                    <button
                      aria-label={`Današnja kupovina završena. Vaša današnja zarada ${formatPrice(completedEarnings ?? 0)}. Pogledaj račun.`}
                      className="store-completed-notice"
                      onClick={() => navigate('/rezultat')}
                      type="button"
                    >
                      <span className="store-notice-heading">Današnja kupovina završena!</span>
                      <span className="store-notice-label">Vaša današnja zarada</span>
                      <strong className="store-notice-earnings">{formatPrice(completedEarnings)}</strong>
                      <span className="store-notice-action">Pogledaj račun</span>
                      <span className="store-notice-tomorrow">Vidimo se sutra!</span>
                    </button>
                  </div>
                </foreignObject>
              )}
            </svg>
          )}
          <div className="store-scene-overlays">
            {!completed && (
              <button
                className="store-door-hotspot"
                style={doorBounds ? {
                  left: `${doorBounds.left}px`,
                  top: `${doorBounds.top}px`,
                  width: `${doorBounds.width}px`,
                  height: `${doorBounds.height}px`,
                } : undefined}
                aria-label={actionLabel}
                aria-describedby="store-door-help"
                disabled={!available || entryPending}
                onPointerEnter={event => {
                  if (event.pointerType === 'mouse' && available) setDoorOpen(true)
                }}
                onPointerLeave={() => setDoorOpen(false)}
                onBlur={() => setDoorOpen(false)}
                onClick={() => { void enter() }}
                type="button"
              />
            )}
            {started && !completed && (
              <span className="visually-hidden">{completedQuestions}/5 artikala skenirano.</span>
            )}
            <span className="visually-hidden" id="store-door-help">
              {accessibleStatus} {available ? 'Odaberi vrata za ulazak u provjereni dnevni izazov.' : ''}
              {cloudNotice && <span role="status">{cloudNotice}</span>}
            </span>
          </div>
        </div>
      </section>
    </main>
  )
}
