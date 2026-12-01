export interface DailyProgress {
  date: string
  challengeId: string | null
  questionIds: string[]
  actualPrices: number[]
  index: number
  guesses: (number | null)[]
  scores: (number | null)[]
  revealed: boolean
  completed: boolean
  updatedAt: number
}

export interface TimedQuestion {
  position: number
  questionId: string
  question: string
  itemName: string
  category: string
  unit: string
  location: string
  outcome: 'active' | 'answered' | 'timed_out'
  startedAt: string
  deadlineAt: string
  serverNow: string | null
  guess: number | null
  actualPrice: number | null
  score: number | null
  explanation: string | null
  sourceName?: string | null
  sourceUrl?: string | null
}

export interface TimedDailyProgress {
  date: string
  challengeId: string | null
  ruleset: 'timed-v1'
  isDemo: boolean
  questions: TimedQuestion[]
  serverRoundTripMs: number
  completed: boolean
  updatedAt: number
}

export interface HistoryEntry { date: string; score: number; accuracy: number | null; exact: number }
export interface QuestionHistoryEntry { date: string; questionIds: string[] }
export interface AppState {
  version: number
  daily: DailyProgress
  timedDaily: TimedDailyProgress | null
  archivedDaily: DailyProgress[]
  archivedTimedDaily: TimedDailyProgress[]
  history: HistoryEntry[]
  questionHistory: QuestionHistoryEntry[]
  currentStreak: number
  bestStreak: number
  totalPoints: number
  bestScore: number
  totalGames: number
  exactGuesses: number
}

export function timedGameRedirectTarget(challengeLoading: boolean, hasProgress: boolean, completed: boolean): '/' | '/rezultat' | null {
  if (challengeLoading) return null
  if (completed) return '/rezultat'
  if (!hasProgress) return '/'
  return null
}

export function homeChallengePresentation(serverDemo: boolean | null | undefined, challengeLocked: boolean, canStart: boolean) {
  return {
    showDemoBadge: serverDemo === true,
    canShowAttemptDetails: !challengeLocked,
    startDisabled: challengeLocked || !canStart,
  }
}

export const STORAGE_KEY = 'cifra-progress-v1'
export const guestStorageKey = STORAGE_KEY
export const userStorageKey = (userId: string) => `${STORAGE_KEY}:user:${userId}`

export function croatiaDateKey(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Zagreb',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const get = (type: string) => parts.find(part => part.type === type)?.value || ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

export function millisecondsUntilNextCroatiaDay(now = new Date()) {
  const today = croatiaDateKey(now)
  let low = now.getTime()
  let high = low + 36 * 60 * 60 * 1000
  while (croatiaDateKey(new Date(high)) === today) high += 12 * 60 * 60 * 1000
  while (high - low > 1000) {
    const middle = Math.floor((low + high) / 2)
    if (croatiaDateKey(new Date(middle)) === today) low = middle
    else high = middle
  }
  return high - now.getTime()
}

export function formatCroatianDayCount(value: number) {
  const remainder100 = Math.abs(value) % 100
  const remainder10 = remainder100 % 10
  const unit = remainder10 === 1 && remainder100 !== 11 ? 'dan'
    : remainder10 >= 2 && remainder10 <= 4 && (remainder100 < 12 || remainder100 > 14) ? 'dana'
      : 'dana'
  return `${value} ${unit}`
}

export function formatCroatianDate(dateKey: string) {
  const [year, month, day] = dateKey.split('-').map(Number)
  return new Intl.DateTimeFormat('hr-HR', { day: 'numeric', month: 'long', year: 'numeric' })
    .format(new Date(year, month - 1, day))
}

export function formatPrice(value: number) {
  return new Intl.NumberFormat('hr-HR', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value)
}

export function todayDailyEarnings(state: AppState) {
  const timed = state.timedDaily?.date === state.daily.date ? state.timedDaily : null
  if (!timed) return 0
  return timed.questions.reduce((sum, question) =>
    sum + (question.outcome === 'active' ? 0 : question.score ?? 0), 0)
}

export function mapSourcePointToViewport(
  viewportWidth: number,
  viewportHeight: number,
  sourceWidth: number,
  sourceHeight: number,
  sourceX: number,
  sourceY: number,
  objectPositionX = 0.5,
  objectPositionY = 0.5,
  fit: 'cover' | 'contain' = 'cover',
) {
  const scale = (fit === 'cover' ? Math.max : Math.min)(
    viewportWidth / sourceWidth,
    viewportHeight / sourceHeight,
  )
  const renderedWidth = sourceWidth * scale
  const renderedHeight = sourceHeight * scale
  const cropX = (viewportWidth - renderedWidth) * objectPositionX
  const cropY = (viewportHeight - renderedHeight) * objectPositionY
  return {
    x: cropX + sourceX * scale,
    y: cropY + sourceY * scale,
    renderedWidth,
    renderedHeight,
    scale,
    offsetX: cropX,
    offsetY: cropY,
  }
}

export function parseGuess(raw: string) {
  const trimmed = raw.trim()
  if (!/^\d+(?:[.,]\d{1,2})?$/.test(trimmed)) return null
  const value = Number(trimmed.replace(',', '.'))
  return Number.isFinite(value) && value > 0 && value <= 1_000_000_000 ? value : null
}

export function scoreGuess(guess: number, actual: number) {
  const relativeError = Math.abs(guess - actual) / actual
  return Math.max(0, Math.min(1000, Math.round(1000 * Math.exp(-4 * relativeError))))
}

export const TIMED_QUESTION_DURATION_MS = 20_000

export function remainingTimerMs(deadlineMs: number, nowMs: number) {
  return Math.max(0, deadlineMs - nowMs)
}

export function selectDailyQuestions(date: string, questionHistory: QuestionHistoryEntry[] = []): string[] {
  void questionHistory
  return Array.from({ length: 5 }, (_, index) => `server-pending-${date}-${index + 1}`)
}

export function getQuestions(ids: string[]) {
  return ids.map(id => ({
    id,
    question: 'Pitanje nije dostupno bez veze sa serverom.',
    itemName: '',
    category: '',
    actualPrice: 0,
    currency: 'EUR' as const,
    unit: '',
    location: '',
    image: '',
    explanation: '',
    source: '',
    lastUpdated: '',
    difficulty: 'medium' as const,
  }))
}

export function newDaily(date: string, questionIds?: string[], challengeId: string | null = null, questionHistory: QuestionHistoryEntry[] = []): DailyProgress {
  const selectedQuestionIds=questionIds??selectDailyQuestions(date,questionHistory)
  return {
    date,
    challengeId,
    questionIds: [...selectedQuestionIds],
    actualPrices: Array(5).fill(0),
    index: 0,
    guesses: Array(5).fill(null),
    scores: Array(5).fill(null),
    revealed: false,
    completed: false,
    updatedAt: Date.now(),
  }
}

function normalizeDaily(value: unknown): DailyProgress | null {
  if (!value || typeof value !== 'object') return null
  const daily = value as Partial<DailyProgress>
  if (typeof daily.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(daily.date)
    || !Array.isArray(daily.questionIds) || daily.questionIds.length !== 5
    || daily.questionIds.some(id => typeof id !== 'string')
    || new Set(daily.questionIds).size !== 5
    || !Array.isArray(daily.guesses) || daily.guesses.length !== 5
    || !Array.isArray(daily.scores) || daily.scores.length !== 5
    || !Number.isInteger(daily.index) || (daily.index ?? -1) < 0 || (daily.index ?? 5) > 4
    || daily.guesses.some(value => value !== null && (typeof value !== 'number' || !Number.isFinite(value) || value <= 0))
    || daily.scores.some(value => value !== null && (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 1000))) {
    return null
  }

  return {
    date: daily.date,
    challengeId: typeof daily.challengeId === 'string' ? daily.challengeId : null,
    questionIds: [...daily.questionIds],
    actualPrices: Array.isArray(daily.actualPrices) && daily.actualPrices.length === 5
      && daily.actualPrices.every(price => typeof price === 'number' && Number.isFinite(price) && price > 0)
      ? [...daily.actualPrices]
      : Array(5).fill(0),
    index: daily.index ?? 0,
    guesses: [...daily.guesses],
    scores: [...daily.scores],
    revealed: Boolean(daily.revealed),
    completed: Boolean(daily.completed),
    updatedAt: typeof daily.updatedAt === 'number' ? daily.updatedAt : 0,
  }
}

function normalizeTimedDaily(value: unknown): TimedDailyProgress | null {
  if (!value || typeof value !== 'object') return null
  const progress = value as Partial<TimedDailyProgress>
  const timedQuestions = Array.isArray(progress.questions) ? progress.questions : null
  if (typeof progress.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(progress.date)
    || progress.ruleset !== 'timed-v1'
    || !timedQuestions || timedQuestions.length > 5
    || !Number.isFinite(progress.serverRoundTripMs) || (progress.serverRoundTripMs ?? -1) < 0
    || !timedQuestions.every((question, index) => question && question.position === index + 1
      && typeof question.questionId === 'string' && typeof question.question === 'string'
      && typeof question.itemName === 'string' && typeof question.category === 'string'
      && typeof question.unit === 'string' && typeof question.location === 'string'
      && ['active', 'answered', 'timed_out'].includes(question.outcome)
      && typeof question.startedAt === 'string' && Number.isFinite(Date.parse(question.startedAt))
      && typeof question.deadlineAt === 'string' && Number.isFinite(Date.parse(question.deadlineAt))
      && Date.parse(question.deadlineAt) - Date.parse(question.startedAt) === TIMED_QUESTION_DURATION_MS
      && (question.serverNow === null || (typeof question.serverNow === 'string' && Number.isFinite(Date.parse(question.serverNow))))
      && (question.guess === null || (typeof question.guess === 'number' && Number.isFinite(question.guess) && question.guess > 0))
      && (question.actualPrice === null || (typeof question.actualPrice === 'number' && Number.isFinite(question.actualPrice) && question.actualPrice > 0))
      && (question.score === null || (Number.isInteger(question.score) && question.score >= 0 && question.score <= 1000))
      && (question.explanation === null || typeof question.explanation === 'string')
      && (question.sourceName === undefined || question.sourceName === null || typeof question.sourceName === 'string')
      && (question.sourceUrl === undefined || question.sourceUrl === null || typeof question.sourceUrl === 'string')
      && (question.outcome === 'active'
        ? question.guess === null && question.actualPrice === null && question.score === null && question.explanation === null
        : question.outcome === 'answered'
          ? question.guess !== null && question.actualPrice !== null && question.score !== null
          : question.guess === null && question.actualPrice !== null && question.score === 0))
    || timedQuestions.filter(question => question.outcome === 'active').length > 1
    || timedQuestions.some((question, index) => question.outcome === 'active' && index !== timedQuestions.length - 1)) {
    return null
  }
  if (progress.completed && (timedQuestions.length !== 5 || timedQuestions.some(question => question.outcome === 'active'))) {
    return null
  }

  return {
    date: progress.date,
    challengeId: typeof progress.challengeId === 'string' ? progress.challengeId : null,
    ruleset: progress.ruleset,
    isDemo: Boolean(progress.isDemo),
    questions: timedQuestions.map(question => ({ ...question })),
    serverRoundTripMs: progress.serverRoundTripMs ?? 0,
    completed: Boolean(progress.completed),
    updatedAt: typeof progress.updatedAt === 'number' ? progress.updatedAt : 0,
  }
}

function defaultState(today: string): AppState {
  return {
    version: 3,
    daily: newDaily(today),
    timedDaily: null,
    archivedDaily: [],
    archivedTimedDaily: [],
    history: [],
    questionHistory: [],
    currentStreak: 0,
    bestStreak: 0,
    totalPoints: 0,
    bestScore: 0,
    totalGames: 0,
    exactGuesses: 0,
  }
}

export function loadState(storageKey = STORAGE_KEY, today = croatiaDateKey()): AppState {
  const fallback = defaultState(today)
  try {
    const raw = localStorage.getItem(storageKey)
    if (!raw) return fallback
    const saved = JSON.parse(raw) as Partial<AppState>
    const daily = normalizeDaily(saved.daily)
    if ((saved.version !== 1 && saved.version !== 2 && saved.version !== 3) || !daily) return fallback

    const archived = (Array.isArray(saved.archivedDaily) ? saved.archivedDaily : [])
      .map(normalizeDaily)
      .filter((entry): entry is DailyProgress => Boolean(entry))
    const archivedTimed = (Array.isArray(saved.archivedTimedDaily) ? saved.archivedTimedDaily : [])
      .map(normalizeTimedDaily)
      .filter((entry): entry is TimedDailyProgress => Boolean(entry))
    const timedDaily = normalizeTimedDaily(saved.timedDaily)
    const questionHistory = Array.isArray(saved.questionHistory)
      ? saved.questionHistory.filter(entry=>entry&&/^\d{4}-\d{2}-\d{2}$/.test(entry.date)&&Array.isArray(entry.questionIds))
        .map(entry=>({date:entry.date,questionIds:entry.questionIds.filter(id=>typeof id==='string')}))
        .filter(entry=>entry.questionIds.length===5&&new Set(entry.questionIds).size===5)
      : []
    if (daily.date !== today && (daily.completed||daily.guesses.some(guess => guess !== null))) {
      if(!questionHistory.some(entry=>entry.date===daily.date))questionHistory.push({date:daily.date,questionIds:daily.questionIds})
      if(!daily.completed)archived.push(daily)
    }
    if (timedDaily && timedDaily.date !== today) archivedTimed.push(timedDaily)
    const recentQuestionHistory=questionHistory.sort((a,b)=>a.date.localeCompare(b.date)).slice(-30)
    const currentDaily = daily.date === today ? daily : newDaily(today,undefined,null,recentQuestionHistory)
    const history = Array.isArray(saved.history) ? saved.history.filter(entry =>
      entry && /^\d{4}-\d{2}-\d{2}$/.test(entry.date)
      && Number.isFinite(entry.score) && (entry.accuracy === null || Number.isFinite(entry.accuracy)) && Number.isFinite(entry.exact),
    ) : []

    return {
      version: 3,
      daily: currentDaily,
      timedDaily: timedDaily?.date === today ? timedDaily : null,
      archivedDaily: archived.filter(entry => !entry.completed).slice(-30),
      archivedTimedDaily: archivedTimed.filter(entry => !entry.completed).slice(-30),
      history,
      questionHistory: recentQuestionHistory,
      currentStreak: getActiveStreak(
        history.length ? history[history.length - 1].date : null,
        today,
        typeof saved.currentStreak === 'number' ? saved.currentStreak : 0,
      ),
      bestStreak: typeof saved.bestStreak === 'number' ? saved.bestStreak : 0,
      totalPoints: typeof saved.totalPoints === 'number' ? saved.totalPoints : 0,
      bestScore: typeof saved.bestScore === 'number' ? saved.bestScore : 0,
      totalGames: typeof saved.totalGames === 'number' ? saved.totalGames : 0,
      exactGuesses: typeof saved.exactGuesses === 'number' ? saved.exactGuesses : 0,
    }
  } catch {
    return fallback
  }
}

export function saveState(state: AppState, storageKey = STORAGE_KEY) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(state))
    return true
  } catch {
    return false
  }
}

export function rolloverDaily(state: AppState, today: string, questionIds?: string[], challengeId: string | null = null) {
  if (state.daily.date === today) return state
  const timedQuestionIds=state.timedDaily?.date===state.daily.date?state.timedDaily.questions.map(question=>question.questionId):[]
  const hasPlayedChallenge=state.daily.completed||state.daily.guesses.some(guess=>guess!==null)||timedQuestionIds.length>0
  const questionHistory=hasPlayedChallenge
    ?[...state.questionHistory.filter(entry=>entry.date!==state.daily.date),{date:state.daily.date,questionIds:timedQuestionIds.length?timedQuestionIds:state.daily.questionIds}].sort((a,b)=>a.date.localeCompare(b.date)).slice(-30)
    :state.questionHistory
  const archivedDaily = !state.daily.completed && state.daily.guesses.some(guess => guess !== null)
    ? [...state.archivedDaily, state.daily].slice(-30)
    : state.archivedDaily
  const archivedTimedDaily = state.timedDaily && !state.timedDaily.completed
    ? [...state.archivedTimedDaily, state.timedDaily].slice(-30)
    : state.archivedTimedDaily
  return {
    ...state,
    version: 3,
    daily: newDaily(today, questionIds??selectDailyQuestions(today,questionHistory), challengeId, questionHistory),
    timedDaily: null,
    archivedDaily,
    archivedTimedDaily,
    questionHistory,
    currentStreak: getActiveStreak(
      state.history.length ? state.history[state.history.length - 1].date : null,
      today,
      state.currentStreak,
    ),
  }
}

export function daysBetween(a: string, b: string) {
  const first = a.split('-').map(Number)
  const second = b.split('-').map(Number)
  const firstUtc = Date.UTC(first[0], first[1] - 1, first[2])
  const secondUtc = Date.UTC(second[0], second[1] - 1, second[2])
  return Math.round((secondUtc - firstUtc) / 86400000)
}

export function getActiveStreak(lastDate: string | null, today: string, currentStreak: number) {
  if (!lastDate) return 0
  const elapsed = daysBetween(lastDate, today)
  return elapsed >= 0 && elapsed <= 1 ? currentStreak : 0
}

export function challengeNumber(date: string) {
  const [year, month, day] = date.split('-').map(Number)
  const value = Date.UTC(year, month - 1, day) - Date.UTC(2026, 0, 1)
  return Math.max(1, Math.floor(value / 86400000) + 1)
}

export function calculateStreak(lastDate: string | null, today: string, currentStreak: number) {
  if (lastDate === today) return currentStreak
  if (!lastDate) return 1
  return daysBetween(lastDate, today) === 1 ? currentStreak + 1 : 1
}
