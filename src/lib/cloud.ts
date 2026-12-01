import type { User } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { croatiaDateKey, getActiveStreak, type AppState, type HistoryEntry } from './game'
import { normalizeUsername, usernameValidationMessage, type PublicProfile } from './identity'
import { shiftDateKey } from './statistics'

export interface CloudGameplayMode {
  timed_enabled: boolean
  challenge_id: string
  challenge_date: string
  is_demo: boolean
  attempt_ruleset: 'untimed-v1' | 'timed-v1' | null
  has_result: boolean
}

export type StorefrontLockState =
  | 'completed-other'
  | 'unfinished-other'
  | 'unknown-other'
  | null

export interface CloudTimedQuestion {
  question_position: number
  question_id: string
  question_text: string
  item_name: string
  category: string
  unit: string
  location: string
  outcome: 'active' | 'answered' | 'timed_out'
  started_at: string
  deadline_at: string
  server_now: string
  guess: number | null
  actual_price: number | null
  question_score: number | null
  explanation: string | null
  source_name?: string | null
  source_url?: string | null
  duplicate: boolean
}

export interface CloudTimedAttemptStart extends CloudTimedQuestion {
  attempt_token: string
}

export interface CloudTimedResult {
  result_id: string
  total_score: number
  question_scores: number[]
  guesses: (number | null)[]
  exact_guesses: number
  average_error_percent: number | null
  current_streak: number
  best_streak: number
  duplicate: boolean
}

export interface CloudSnapshot {
  userId: string
  profile: PublicProfile | null
  currentStreak: number
  bestStreak: number
  totalGames: number
  totalPoints: number
  bestScore: number
  exactGuesses: number
  history: HistoryEntry[]
  todayResult: {
    challengeId: string
    guesses: (number | null)[]
    scores: number[]
  } | null
}

export function isDailyAttemptOwnedByAnotherAccount(error: unknown): boolean {
  const message = typeof error === 'string'
    ? error
    : typeof error === 'object' && error !== null
      && 'message' in error && typeof error.message === 'string'
      ? error.message
      : ''
  return message.includes('daily_attempt_owned_by_another_account')
}

export function withAvailabilityNotice(message: string, unavailable: boolean): string {
  const notice = 'Sigurna igra trenutačno nije dostupna.'
  if (!unavailable || message.includes(notice)) return message
  return `${message.trim()}${message.trim() ? ' ' : ''}${notice}`
}

const browserClaimStorageKey = 'cifra-browser-claim-v2'
const browserClaimHandoffStorageKey = 'cifra-browser-claim-handoff-v1'
const claimTokenPattern = /^[0-9a-f]{64}$/
const claimIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const claimRotationWindowMs = 7 * 24 * 60 * 60 * 1000

export interface BrowserClaimCredential {
  claimId: string
  token: string
  expiresAt: string
}

export function parseBrowserClaimCredential(value: string | null): BrowserClaimCredential | null {
  if (value === null) return null
  try {
    const parsed: unknown = JSON.parse(value)
    if (typeof parsed !== 'object' || parsed === null) return null
    const credential = parsed as Record<string, unknown>
    if (typeof credential.claimId !== 'string' || !claimIdPattern.test(credential.claimId)
      || typeof credential.token !== 'string' || !claimTokenPattern.test(credential.token)
      || typeof credential.expiresAt !== 'string' || !Number.isFinite(Date.parse(credential.expiresAt))) {
      return null
    }
    return {
      claimId: credential.claimId,
      token: credential.token,
      expiresAt: credential.expiresAt,
    }
  } catch {
    return null
  }
}

export function shouldRotateBrowserClaim(expiresAt: string, now = Date.now()): boolean {
  return Date.parse(expiresAt) <= now + claimRotationWindowMs
}

function storeBrowserClaim(credential: BrowserClaimCredential): void {
  try {
    localStorage.setItem(browserClaimStorageKey, JSON.stringify(credential))
  } catch {
    throw new Error('Preglednik ne može spremiti sigurnosni ključ ovog uređaja.')
  }
}

export async function getOrCreateBrowserClaim(): Promise<string> {
  if (!supabase) throw new Error('Supabase nije konfiguriran.')
  let stored: string | null
  try {
    stored = localStorage.getItem(browserClaimStorageKey)
  } catch {
    throw new Error('Preglednik ne može spremiti sigurnosni ključ ovog uređaja.')
  }

  let credential = parseBrowserClaimCredential(stored)
  if (stored !== null && !credential) {
    if (/^[0-9a-f]{64}$/.test(stored)) {
      throw new Error('Sigurnosni ključ ovog preglednika nije valjan. Izbriši spremljene podatke CIFRA-e i pokušaj ponovno.')
    }
    throw new Error('Podaci sigurnosnog ključa ovog preglednika nisu valjani. Obrati se podršci prije brisanja spremljenih podataka.')
  }

  if (credential) {
    let handoffToken: string | null
    try {
      handoffToken = sessionStorage.getItem(browserClaimHandoffStorageKey)
    } catch {
      throw new Error('Preglednik ne može pročitati autorizaciju za promjenu računa.')
    }
    let bindResponse = await supabase.rpc('phase4_bind_browser_claim', {
      p_claim_token: credential.token,
      p_handoff_token: handoffToken,
    })
    for (let retry = 0; retry < 3 && bindResponse.error?.message.includes('browser_claim_credential_stale'); retry += 1) {
      try {
        await new Promise(resolve => setTimeout(resolve, 50))
        const latest = parseBrowserClaimCredential(localStorage.getItem(browserClaimStorageKey))
        if (latest && latest.claimId === credential.claimId && latest.token !== credential.token) {
          credential = latest
          bindResponse = await supabase.rpc('phase4_bind_browser_claim', {
            p_claim_token: credential.token,
            p_handoff_token: handoffToken,
          })
        }
      } catch {
        throw new Error('Preglednik ne može provjeriti rotirani sigurnosni ključ.')
      }
    }
    if (bindResponse.error) throw bindResponse.error
    if (handoffToken) {
      try {
        sessionStorage.removeItem(browserClaimHandoffStorageKey)
      } catch {
        throw new Error('Autorizacija za promjenu računa nije se mogla ukloniti.')
      }
    }

    let rotationResponse = await supabase.rpc('phase4_rotate_browser_claim', {
      p_claim_id: credential.claimId,
      p_current_token: credential.token,
      p_force: false,
    })
    for (let retry = 0; retry < 3 && rotationResponse.error?.message.includes('browser_claim_credential_stale'); retry += 1) {
      try {
        await new Promise(resolve => setTimeout(resolve, 50))
        const latest = parseBrowserClaimCredential(localStorage.getItem(browserClaimStorageKey))
        if (latest && latest.token !== credential.token) {
          credential = latest
          rotationResponse = await supabase.rpc('phase4_rotate_browser_claim', {
            p_claim_id: credential.claimId,
            p_current_token: credential.token,
            p_force: false,
          })
        }
      } catch {
        throw new Error('Preglednik ne može provjeriti rotirani sigurnosni ključ.')
      }
    }
    if (rotationResponse.error) throw rotationResponse.error
    const { data } = rotationResponse
    if (typeof data === 'object' && data !== null && 'token' in data
      && typeof data.token === 'string' && claimTokenPattern.test(data.token)
      && 'expires_at' in data && typeof data.expires_at === 'string'
      && Number.isFinite(Date.parse(data.expires_at))
      && !shouldRotateBrowserClaim(data.expires_at)) {
      credential = { ...credential, token: data.token, expiresAt: data.expires_at }
      storeBrowserClaim(credential)
    } else if (typeof data === 'object' && data !== null && 'token' in data && data.token === null) {
      try {
        const latest = parseBrowserClaimCredential(localStorage.getItem(browserClaimStorageKey))
        if (latest) credential = latest
      } catch {
        throw new Error('Preglednik ne može provjeriti rotirani sigurnosni ključ.')
      }
      if (Date.parse(credential.expiresAt) <= Date.now()) {
        throw new Error('Sigurnosni ključ je istekao i nije se mogao rotirati. Pokušaj ponovno.')
      }
    } else {
      throw new Error('Poslužitelj nije vratio valjan sigurnosni ključ.')
    }
    return credential.token
  }

  const { data, error } = await supabase.rpc('phase4_create_browser_claim')
  if (error) throw error
  if (typeof data !== 'object' || data === null
    || !('claim_id' in data) || typeof data.claim_id !== 'string'
    || !('token' in data) || typeof data.token !== 'string'
    || !('expires_at' in data) || typeof data.expires_at !== 'string') {
    throw new Error('Poslužitelj nije izdao valjan sigurnosni ključ za ovaj preglednik.')
  }
  credential = {
    claimId: data.claim_id,
    token: data.token,
    expiresAt: data.expires_at,
  }
  if (!claimIdPattern.test(credential.claimId) || !claimTokenPattern.test(credential.token)
    || !Number.isFinite(Date.parse(credential.expiresAt))) {
    throw new Error('Poslužitelj nije izdao valjan sigurnosni ključ za ovaj preglednik.')
  }
  storeBrowserClaim(credential)
  return credential.token
}

export async function authorizeBrowserClaimHandoff(): Promise<void> {
  if (!supabase) throw new Error('Supabase nije konfiguriran.')
  const claimToken = await getOrCreateBrowserClaim()
  let credential: BrowserClaimCredential | null
  try {
    credential = parseBrowserClaimCredential(localStorage.getItem(browserClaimStorageKey))
  } catch {
    throw new Error('Preglednik ne može pročitati sigurnosni ključ ovog uređaja.')
  }
  if (!credential || credential.token !== claimToken) {
    throw new Error('Sigurnosni ključ ovog preglednika nije dostupan.')
  }
  const { data, error } = await supabase.rpc('phase4_authorize_browser_claim_handoff', {
    p_claim_id: credential.claimId,
  })
  if (error) throw error
  if (typeof data !== 'string' || !claimTokenPattern.test(data)) {
    throw new Error('Poslužitelj nije odobrio promjenu računa.')
  }
  try {
    sessionStorage.setItem(browserClaimHandoffStorageKey, data)
  } catch {
    throw new Error('Preglednik ne može spremiti autorizaciju za promjenu računa.')
  }
}

export async function prepareBrowserAttempt(date: string, claimToken: string): Promise<void> {
  if (!supabase) throw new Error('Supabase nije konfiguriran.')
  const { error } = await supabase.rpc('phase4_prepare_browser_attempt', {
    p_challenge_date: date,
    p_claim_token: claimToken,
  })
  if (error) throw error
}

export async function fetchTodayGameplayMode(date: string): Promise<CloudGameplayMode> {
  if (!supabase) throw new Error('Supabase nije konfiguriran.')
  const { data, error } = await supabase.rpc('get_today_game_mode', {
    p_challenge_date: date,
  })
  if (error) throw error
  const mode = data?.[0]
  if (!mode) throw new Error('Poslužitelj nije vratio način igre za današnji izazov.')
  return mode
}

export async function fetchStorefrontLockState(date: string, claimToken: string): Promise<StorefrontLockState> {
  if (!supabase) return null
  const { data, error } = await supabase.rpc('phase5_get_storefront_lock_state', {
    p_challenge_date: date,
    p_claim_token: claimToken,
  })
  if (error) return null
  const status = data?.[0]?.lock_status
  return status === 'completed_other'
    ? 'completed-other'
    : status === 'unfinished_other'
      ? 'unfinished-other'
      : status === 'unknown_other'
        ? 'unknown-other'
        : null
}

export async function startTimedDailyAttempt(date: string, claimToken: string): Promise<CloudTimedAttemptStart> {
  if (!supabase) throw new Error('Supabase nije konfiguriran.')
  const { data, error } = await supabase.rpc('phase4_start_timed_daily_attempt', {
    p_challenge_date: date,
    p_claim_token: claimToken,
  })
  if (error) throw error
  const attempt = data?.[0]
  if (!attempt?.attempt_token) throw new Error('Poslužitelj nije otvorio vremenski pokušaj.')
  return attempt
}

export async function fetchTimedAttemptProgress(date: string, claimToken: string): Promise<CloudTimedQuestion[]> {
  if (!supabase) throw new Error('Supabase nije konfiguriran.')
  const { data, error } = await supabase.rpc('phase4_get_timed_attempt_progress', {
    p_challenge_date: date,
    p_claim_token: claimToken,
  })
  if (error) throw error
  return data ?? []
}

export async function startTimedQuestion(
  date: string,
  position: number,
  attemptToken: string,
  claimToken: string,
): Promise<CloudTimedQuestion> {
  if (!supabase) throw new Error('Supabase nije konfiguriran.')
  const { data, error } = await supabase.rpc('phase4_start_timed_question', {
    p_challenge_date: date,
    p_question_position: position,
    p_attempt_token: attemptToken,
    p_claim_token: claimToken,
  })
  if (error) throw error
  const question = data?.[0]
  if (!question) throw new Error('Poslužitelj nije pokrenuo sljedeće pitanje.')
  return question
}

export async function submitTimedAnswer(
  date: string,
  position: number,
  guess: number,
  attemptToken: string,
  claimToken: string,
): Promise<CloudTimedQuestion> {
  if (!supabase) throw new Error('Supabase nije konfiguriran.')
  const { data, error } = await supabase.rpc('phase4_submit_timed_answer', {
    p_challenge_date: date,
    p_question_position: position,
    p_guess: guess,
    p_attempt_token: attemptToken,
    p_claim_token: claimToken,
  })
  if (error) throw error
  const answer = data?.[0]
  if (!answer) throw new Error('Poslužitelj nije potvrdio odgovor.')
  return answer
}

export async function expireTimedQuestion(
  date: string,
  position: number,
  attemptToken: string,
  claimToken: string,
): Promise<CloudTimedQuestion> {
  if (!supabase) throw new Error('Supabase nije konfiguriran.')
  const { data, error } = await supabase.rpc('phase4_expire_timed_question', {
    p_challenge_date: date,
    p_question_position: position,
    p_attempt_token: attemptToken,
    p_claim_token: claimToken,
  })
  if (error) throw error
  const question = data?.[0]
  if (!question) throw new Error('Poslužitelj nije potvrdio istek vremena.')
  return question
}

export async function submitTimedResult(date: string, attemptToken: string, claimToken: string): Promise<CloudTimedResult> {
  if (!supabase) throw new Error('Supabase nije konfiguriran.')
  const { data, error } = await supabase.rpc('phase4_submit_timed_daily_result', {
    p_challenge_date: date,
    p_attempt_token: attemptToken,
    p_claim_token: claimToken,
  })
  if (error) throw error
  const result = data?.[0]
  if (!result) throw new Error('Poslužitelj nije vratio završni rezultat.')
  return result
}

export async function fetchCloudSnapshot(user: User): Promise<CloudSnapshot> {
  if (!supabase) throw new Error('Supabase nije konfiguriran.')
  const today = croatiaDateKey()
  const firstDay = shiftDateKey(today, -29)
  const [statsResponse, historyResponse, profileResponse] = await Promise.all([
    supabase.from('user_statistics').select('*').eq('user_id', user.id).maybeSingle(),
    supabase.from('game_results').select('challenge_id,challenge_date,total_score,exact_guesses,average_error_percent,guesses,question_scores')
      .eq('user_id', user.id).gte('challenge_date', firstDay).lte('challenge_date', today)
      .order('challenge_date', { ascending: false }).limit(30),
    supabase.from('profiles').select('username,display_name').eq('id', user.id).maybeSingle(),
  ])
  if (statsResponse.error) throw statsResponse.error
  if (historyResponse.error) throw historyResponse.error
  if (profileResponse.error) throw profileResponse.error

  const results = historyResponse.data ?? []
  const latestResult = results[0]
  const history: HistoryEntry[] = [...results].reverse().map((result) => ({
    date: result.challenge_date,
    score: result.total_score,
    exact: result.exact_guesses,
    accuracy: result.average_error_percent === null
      ? null
      : Math.max(0, 100 - Number(result.average_error_percent)),
  }))

  const stats = statsResponse.data
  const profile = profileResponse.data
  return {
    userId: user.id,
    profile: profile
      ? { username: profile.username, display_name: profile.display_name }
      : null,
    currentStreak: getActiveStreak(stats?.last_completed_date ?? null, croatiaDateKey(), stats?.current_streak ?? 0),
    bestStreak: stats?.best_streak ?? 0,
    totalGames: stats?.total_games ?? 0,
    totalPoints: stats?.total_points ?? 0,
    bestScore: stats?.best_score ?? 0,
    exactGuesses: stats?.exact_guesses ?? 0,
    history,
    todayResult: latestResult?.challenge_date === today
      ? {
          challengeId: latestResult.challenge_id,
          guesses: latestResult.guesses,
          scores: latestResult.question_scores,
        }
      : null,
  }
}

export async function updatePublicUsername(user: User, value: string): Promise<PublicProfile> {
  if (!supabase) throw new Error('Supabase nije konfiguriran.')
  const validationMessage = usernameValidationMessage(value)
  if (validationMessage) throw new Error(validationMessage)

  const username = normalizeUsername(value)
  const { data, error } = await supabase.from('profiles')
    .update({ username })
    .eq('id', user.id)
    .select('username,display_name')
    .maybeSingle()

  if (error?.code === '23505') throw new Error('To korisničko ime već je zauzeto. Odaberi drugo.')
  if (error) throw error
  if (!data) throw new Error('Profil nije pronađen. Ponovno se prijavi i pokušaj opet.')
  return { username: data.username, display_name: data.display_name }
}

export function mergeCloudSnapshot(state: AppState, snapshot: CloudSnapshot): AppState {
  return {
    ...state,
    currentStreak: snapshot.currentStreak,
    bestStreak: snapshot.bestStreak,
    totalGames: snapshot.totalGames,
    totalPoints: snapshot.totalPoints,
    bestScore: snapshot.bestScore,
    exactGuesses: snapshot.exactGuesses,
    history: snapshot.history,
  }
}
