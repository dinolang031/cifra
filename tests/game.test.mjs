import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { createServer } from 'vite'

let vite
let game
let cloud
let cashRegisterInput
let checkout
let titles
let audio
let storefront
let loyaltyCard
let sceneNavigation
let checkoutComponents
let cashRegister
let app
let identity
let statistics
let statisticsLedger
let rpcHandler
const rpcCalls = []

before(async () => {
  globalThis.__cifraSupabaseMock = {
    rpc(name, args) {
      rpcCalls.push({ name, args })
      return rpcHandler(name, args)
    },
  }
  vite = await createServer({
    plugins: [{
      name: 'cifra-test-supabase-mock',
      enforce: 'pre',
      resolveId(source, importer) {
        if (source === './supabase' && importer?.replaceAll('\\', '/').endsWith('/src/lib/cloud.ts')) {
          return '\0cifra-test-supabase'
        }
        return null
      },
      load(id) {
        if (id === '\0cifra-test-supabase') {
          return 'export const supabase = globalThis.__cifraSupabaseMock'
        }
        return null
      },
    }],
    server: { middlewareMode: true },
    appType: 'custom',
  })
  game = await vite.ssrLoadModule('/src/lib/game.ts')
  cloud = await vite.ssrLoadModule('/src/lib/cloud.ts')
  cashRegisterInput = await vite.ssrLoadModule('/src/components/cashRegisterInput.ts')
  checkout = await vite.ssrLoadModule('/src/lib/checkout.ts')
  titles = await vite.ssrLoadModule('/src/lib/titles.ts')
  identity = await vite.ssrLoadModule('/src/lib/identity.ts')
  statistics = await vite.ssrLoadModule('/src/lib/statistics.ts')
  audio = await vite.ssrLoadModule('/src/lib/audio.ts')
  storefront = await vite.ssrLoadModule('/src/components/StorefrontHome.tsx')
  loyaltyCard = await vite.ssrLoadModule('/src/components/LoyaltyCardDialog.tsx')
  sceneNavigation = await vite.ssrLoadModule('/src/components/SceneNavigation.tsx')
  checkoutComponents = await vite.ssrLoadModule('/src/components/CheckoutExperience.tsx')
  cashRegister = await vite.ssrLoadModule('/src/components/CashRegister.tsx')
  statisticsLedger = await vite.ssrLoadModule('/src/components/StatisticsLedger.tsx')
  app = await vite.ssrLoadModule('/src/App.tsx')
})

function renderStorefront({
  timedDaily = null,
  challengeLoading = false,
  challengeLocked = false,
  canStart = true,
  cloudNotice = '',
  completedResultConfirmed = false,
  completedEarnings = null,
  lockState = null,
  signedIn = false,
} = {}) {
  const props = {
    state: { daily: { date: '2026-11-29' }, timedDaily },
    onStart: async () => false,
    cloudNotice,
    challengeLoading,
    challengeLocked,
    canStart,
    serverDemo: false,
    completedResultConfirmed,
    completedEarnings,
    lockState,
    signedIn,
    displayName: 'Kupac',
    todayTitle: null,
    onAccount() {},
    onRegister() {},
    onLoyalty() {},
    onHow() {},
    onEnterStore() {},
  }
  return renderToStaticMarkup(createElement(
    MemoryRouter,
    null,
    createElement(storefront.StorefrontHome, props),
  ))
}

after(async () => {
  await vite?.close()
  delete globalThis.__cifraSupabaseMock
})

function installStorage(localValue = null, sessionValue = null) {
  globalThis.localStorage = {
    value: localValue,
    getItem() { return this.value },
    setItem(_key, value) { this.value = value },
    removeItem() { this.value = null },
  }
  globalThis.sessionStorage = {
    value: sessionValue,
    getItem() { return this.value },
    setItem(_key, value) { this.value = value },
    removeItem() { this.value = null },
  }
  rpcCalls.length = 0
}

test('daily question placeholders contain no question text or answer prices', () => {
  const daily = game.newDaily('2026-11-25')
  const questions = game.getQuestions(daily.questionIds)

  assert.equal(daily.questionIds.length, 5)
  assert.ok(daily.questionIds.every(id => id.startsWith('server-pending-')))
  assert.ok(questions.every(question => question.actualPrice === 0))
  assert.ok(questions.every(question => question.question.includes('nije dostupno')))
  assert.equal(daily.actualPrices.every(price => price === 0), true)
})

test('cash register keys support decimal commas, clear, backspace, and input bounds', () => {
  const { editCashRegisterInput, normalizeCashRegisterInput } = cashRegisterInput

  assert.equal(editCashRegisterInput('', 'decimal'), '0,')
  assert.equal(editCashRegisterInput('12', '3'), '123')
  assert.equal(editCashRegisterInput('12,3', 'decimal'), '12,3')
  assert.equal(editCashRegisterInput('12,3', 'backspace'), '12,')
  assert.equal(editCashRegisterInput('12,3', 'clear'), '')
  assert.equal(normalizeCashRegisterInput('12.34'), '12,34')
  assert.equal(editCashRegisterInput('12345678901,', '9'), '12345678901,9')
  assert.equal(editCashRegisterInput('123456789012,', '9'), '123456789012,')
})

test('checkout percentage error only exists for resolved prices', () => {
  const { calculatePercentageError } = checkout

  assert.equal(calculatePercentageError(120, 100), 20)
  assert.equal(calculatePercentageError(100, 100), 0)
  assert.equal(calculatePercentageError(null, 100), null)
  assert.equal(calculatePercentageError(null, null), null)
  assert.equal(calculatePercentageError(100, 0), null)
})

test('resolved register retains only the server-accepted guess', () => {
  const { cashRegisterDisplayValue } = checkout

  assert.equal(cashRegisterDisplayValue({ outcome: 'answered', guess: 7.5 }, ''), '7,50')
  assert.equal(cashRegisterDisplayValue({ outcome: 'timed_out', guess: null }, '9,99'), '')
  assert.equal(cashRegisterDisplayValue({ outcome: 'active', guess: null }, '9,99'), '9,99')
})

test('final result summary includes server earnings and excludes timeouts from guess accuracy', () => {
  const { summarizeTimedResult } = checkout
  const summary = summarizeTimedResult([
    { outcome: 'answered', guess: 100, actualPrice: 100, score: 1000 },
    { outcome: 'answered', guess: 90, actualPrice: 100, score: 600 },
    { outcome: 'timed_out', guess: null, actualPrice: 50, score: 0 },
    { outcome: 'answered', guess: 200, actualPrice: 0, score: 0 },
  ])

  assert.deepEqual(summary, {
    totalEarnings: 1600,
    exactGuesses: 1,
    maximumEarningsPercent: 32,
    averagePercentageError: 5,
  })
  assert.equal(summarizeTimedResult([{ outcome: 'timed_out', guess: null, actualPrice: 50, score: 0 }]).averagePercentageError, null)
})

test('checkout rewards use confirmed server values and skip zero or mismatched answers', () => {
  const { confirmedCheckoutReward } = checkout
  const answered = { outcome: 'answered', guess: 100, actualPrice: 100, score: 1000 }

  assert.deepEqual(confirmedCheckoutReward(answered, 100, 0, 1000), {
    amount: 1000,
    fromTotal: 0,
    total: 1000,
    intensity: 'exact',
  })
  assert.equal(confirmedCheckoutReward({ ...answered, actualPrice: 110, score: 850 }, 100, 100, 950)?.intensity, 'high')
  assert.equal(confirmedCheckoutReward({ ...answered, score: 0 }, 100, 0, 0), null)
  assert.equal(confirmedCheckoutReward({ ...answered, guess: 99 }, 100, 0, 1000), null)
  assert.equal(confirmedCheckoutReward({ ...answered, outcome: 'timed_out', guess: null, score: 0 }, 100, 0, 0), null)
  assert.equal(confirmedCheckoutReward(answered, 100, 500, 1400), null)
  assert.equal(confirmedCheckoutReward(answered, 100, 0, 1000, true), null)
  assert.equal(confirmedCheckoutReward({ ...answered, actualPrice: 110, score: 850 }, 100, 100, 1200)?.fromTotal, 350)
})

test('daily titles match every authoritative score threshold and boundary', () => {
  const expected = [
    [0, 499, 'kuna-counter', 'Još računaš u kunama', '🪙'],
    [500, 999, 'blind-shopper', 'Kupac na slijepo', '🛒'],
    [1000, 1499, 'bargain-hunter', 'Lovac na akcije', '🏷️'],
    [1500, 1999, 'household-economist', 'Kućni ekonomist', '🧮'],
    [2000, 2499, 'entrepreneur', 'Poduzetnik', '💼'],
    [2500, 2999, 'banker', 'Bankar', '💰'],
    [3000, 3499, 'tycoon', 'Tajkun', '💎'],
    [3500, 3999, 'price-doctor', 'Doktor za cijene', '🎓'],
    [4000, 4999, 'millionaire', 'Milijunaš', '🏆'],
    [5000, 5000, 'cifra-king', 'Kralj CIFRE', '👑'],
  ]

  assert.deepEqual(titles.DAILY_TITLES.map(title => [
    title.minScore, title.maxScore, title.id, title.name, title.icon,
  ]), expected)
  for (const [minimum, maximum, id] of expected) {
    assert.equal(titles.dailyTitleProgress(minimum).earned.id, id)
    assert.equal(titles.dailyTitleProgress(maximum).earned.id, id)
  }
  assert.equal(titles.dailyTitleProgress(-1), null)
  assert.equal(titles.dailyTitleProgress(5001), null)
})

test('daily title progress targets the next title and handles the perfect result', () => {
  const progress = titles.dailyTitleProgress(2162)
  assert.equal(progress.earned.name, 'Poduzetnik')
  assert.equal(progress.next.name, 'Bankar')
  assert.equal(progress.remaining, 338)
  assert.equal(progress.percentToNext, 32.4)

  const perfect = titles.dailyTitleProgress(5000)
  assert.equal(perfect.earned.name, 'Kralj CIFRE')
  assert.equal(perfect.next, null)
  assert.equal(perfect.percentToNext, null)
  assert.equal(perfect.remaining, null)
})

test('highest earned title requires a completed game and follows the best daily score', () => {
  assert.equal(titles.highestEarnedTitle(0, 5000), null)
  assert.equal(titles.highestEarnedTitle(1, 0).id, 'kuna-counter')
  assert.equal(titles.highestEarnedTitle(8, 3200).id, 'tycoon')
})

test('public identity never exposes email or generated profile usernames', () => {
  const user = {
    id: '12345678-9abc-4def-8abc-123456789abc',
    is_anonymous: false,
    user_metadata: { display_name: 'iva@example.test', username: 'iva@example.test' },
  }
  assert.equal(identity.publicPlayerName(user, {
    username: 'iva-12345678',
    display_name: null,
  }), null)
  assert.equal(identity.publicPlayerName({
    ...user,
    user_metadata: { username: 'iva-12345678' },
  }, null), null)
  assert.equal(identity.publicPlayerName(user, {
    username: 'iva-12345678',
    display_name: 'Iva custom display',
  }), 'Iva custom display')
  assert.equal(identity.publicPlayerName({ ...user, is_anonymous: true }, {
    username: 'iva',
    display_name: 'Iva',
  }), null)
  assert.match(identity.usernameValidationMessage('x'), /3 do 32/)
  assert.equal(identity.usernameValidationMessage('iva_2026'), '')
})

test('public username updates use the active profile and reject invalid input', async () => {
  const mock = globalThis.__cifraSupabaseMock
  const originalFrom = mock.from
  const calls = []
  mock.from = table => ({
    update(values) {
      calls.push({ table, values })
      return this
    },
    eq(column, value) {
      calls.push({ column, value })
      return this
    },
    select(columns) {
      calls.push({ columns })
      return this
    },
    async maybeSingle() {
      return { data: { username: 'Iva_2026', display_name: 'Independent display' }, error: null }
    },
  })
  try {
    const user = { id: 'user-123', is_anonymous: false }
    const profile = await cloud.updatePublicUsername(user, ' Iva_2026 ')
    assert.deepEqual(profile, { username: 'Iva_2026', display_name: 'Independent display' })
    assert.deepEqual(calls, [
      { table: 'profiles', values: { username: 'Iva_2026' } },
      { column: 'id', value: 'user-123' },
      { columns: 'username,display_name' },
    ])
    await assert.rejects(cloud.updatePublicUsername(user, 'a@b.test'), /slova engleske/)
  } finally {
    if (originalFrom) mock.from = originalFrom
    else delete mock.from
  }
})

test('username normalization preserves capitalization and trims whitespace', () => {
  assert.equal(identity.normalizeUsername('  Dino  '), 'Dino')
  assert.equal(identity.normalizeUsername('DINO'), 'DINO')
  assert.equal(identity.normalizeUsername('dino'), 'dino')
  assert.equal(identity.usernameValidationMessage('  Dino  '), '')
  assert.match(identity.usernameValidationMessage('D@no'), /slova engleske/)
  assert.equal(identity.publicPlayerName(
    { id: '12345678-abcd', is_anonymous: false, user_metadata: {} },
    { username: 'Dino', display_name: 'Different display name' },
  ), 'Dino')
})

test('earnings ledger fills Zagreb calendar days and distinguishes zero from unplayed', () => {
  const history = statistics.buildEarningsLedger([
    { date: '2025-12-31', score: 900, accuracy: 80, exact: 1 },
    { date: '2026-01-03', score: 0, accuracy: 0, exact: 0 },
    { date: '2026-01-04', score: 2450, accuracy: 95, exact: 3 },
  ], '2026-02-01')
  assert.equal(history.length, 30)
  assert.equal(history[0].date, '2026-01-03')
  assert.equal(history[0].score, 0)
  assert.equal(history[1].score, 2450)
  assert.equal(history[2].score, null)
  assert.equal(history[29].date, '2026-02-01')
})

test('statistics ledger displays the empty state and guest registration invitation', () => {
  const emptyMarkup = renderToStaticMarkup(createElement(
    MemoryRouter,
    null,
    createElement(statisticsLedger.StatisticsLedger, {
      state: {
        history: [],
        totalGames: 0,
        totalPoints: 0,
        currentStreak: 0,
        bestStreak: 0,
        bestScore: 0,
        exactGuesses: 0,
      },
      today: '2026-02-01',
      displayName: null,
      highestTitle: null,
      loading: false,
      error: '',
      isGuest: false,
      onRetry() {},
      onRegister() {},
    }),
  ))
  assert.match(emptyMarkup, /Tvoja knjiga još nema zapisa/)
  assert.doesNotMatch(emptyMarkup, /Registriraj se/)

  const noRecentMarkup = renderToStaticMarkup(createElement(
    MemoryRouter,
    null,
    createElement(statisticsLedger.StatisticsLedger, {
      state: {
        history: [{ date: '2025-01-01', score: 1200, accuracy: 80, exact: 1 }],
        totalGames: 5,
        totalPoints: 6000,
        currentStreak: 0,
        bestStreak: 2,
        bestScore: 2000,
        exactGuesses: 3,
      },
      today: '2026-02-01',
      displayName: 'iva',
      highestTitle: titles.DAILY_TITLES[4],
      loading: false,
      error: '',
      isGuest: false,
      onRetry() {},
      onRegister() {},
    }),
  ))
  assert.match(noRecentMarkup, /Još nema dovršenih kupovina za prikaz/)
  assert.doesNotMatch(noRecentMarkup, /Tvoja knjiga još nema zapisa/)

  const guestMarkup = renderToStaticMarkup(createElement(
    MemoryRouter,
    null,
    createElement(statisticsLedger.StatisticsLedger, {
      state: {
        history: [{ date: '2026-01-04', score: 0, accuracy: 0, exact: 0 }],
        totalGames: 1,
        totalPoints: 0,
        currentStreak: 0,
        bestStreak: 0,
        bestScore: 0,
        exactGuesses: 0,
      },
      today: '2026-02-01',
      displayName: null,
      highestTitle: titles.DAILY_TITLES[0],
      loading: false,
      error: '',
      isGuest: true,
      onRetry() {},
      onRegister() {},
    }),
  ))
  assert.match(guestMarkup, /Sačuvaj svoju evidenciju/)
  assert.match(guestMarkup, /Registriraj se/)
})

test('audio preference defaults on, persists changes, and deduplicates confirmed events', () => {
  const previousStorage = globalThis.localStorage
  const values = new Map()
  globalThis.localStorage = {
    getItem(key) { return values.get(key) ?? null },
    setItem(key, value) { values.set(key, value) },
  }

  try {
    assert.equal(audio.readSoundPreference(), true)
    audio.setSoundPreference(false)
    assert.equal(audio.readSoundPreference(), false)
    audio.setSoundPreference(true)
    assert.equal(audio.readSoundPreference(), true)
    assert.equal(audio.claimSoundEvent('date:question:reward'), true)
    assert.equal(audio.claimSoundEvent('date:question:reward'), false)
  } finally {
    globalThis.localStorage = previousStorage
  }
})

test('wallet cash decoration follows the requested visual balance thresholds', () => {
  const { walletFillLevel } = checkout

  assert.deepEqual(
    [0, 999, 1000, 1999, 2000, 2999, 3000, 3999, 4000, 4999, 5000, 5001, Number.NaN]
      .map(walletFillLevel),
    [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 0],
  )
})

test('timed game route waits for authentication and progress hydration before redirecting', () => {
  assert.equal(game.timedGameRedirectTarget(true, false, false), null)
  assert.equal(game.timedGameRedirectTarget(true, false, true), null)
  assert.equal(game.timedGameRedirectTarget(false, false, false), '/')
  assert.equal(game.timedGameRedirectTarget(false, true, false), null)
  assert.equal(game.timedGameRedirectTarget(false, true, true), '/rezultat')
})

test('locked homepage hides attempt progress and only trusts confirmed demo metadata', () => {
  assert.deepEqual(game.homeChallengePresentation(undefined, true, false), {
    showDemoBadge: false,
    canShowAttemptDetails: false,
    startDisabled: true,
  })
  assert.deepEqual(game.homeChallengePresentation(true, true, true), {
    showDemoBadge: true,
    canShowAttemptDetails: false,
    startDisabled: true,
  })
  assert.deepEqual(game.homeChallengePresentation(false, false, false), {
    showDemoBadge: false,
    canShowAttemptDetails: true,
    startDisabled: true,
  })
  assert.deepEqual(game.homeChallengePresentation(false, false, true), {
    showDemoBadge: false,
    canShowAttemptDetails: true,
    startDisabled: false,
  })
})

test('today earnings use resolved server progress only', () => {
  const earningsState = {
    daily: { date: '2026-11-29' },
    timedDaily: {
      date: '2026-11-29',
      questions: [
        { outcome: 'answered', score: 850 },
        { outcome: 'timed_out', score: 0 },
        { outcome: 'active', score: null },
      ],
    },
  }
  assert.equal(game.todayDailyEarnings(earningsState), 850)
  assert.equal(game.todayDailyEarnings({
    ...earningsState,
    timedDaily: { ...earningsState.timedDaily, date: '2026-11-28' },
  }), 0)
})

test('storefront maps desktop and mobile hanging plaques through cover scaling', () => {
  const desktop = game.mapSourcePointToViewport(1280, 720, 1792, 977, 661, 359, 0.5, 0.5)
  const mobile = game.mapSourcePointToViewport(393, 852, 768, 1344, 365, 562, 0.72, 0.5)
  assert.ok(desktop.x > 0 && desktop.x < 1280)
  assert.ok(desktop.y > 0 && desktop.y < 720)
  assert.ok(mobile.x > 0 && mobile.x < 393)
  assert.ok(mobile.y > 0 && mobile.y < 852)
})

test('storefront safely renders open, loading, unfinished, completed, locked, and error states', () => {
  const started = {
    date: '2026-11-29',
    completed: false,
    questions: [{ outcome: 'answered', score: 480 }],
  }
  const finished = {
    date: '2026-11-29',
    completed: true,
    questions: [
      { outcome: 'answered', score: 1000 },
      { outcome: 'answered', score: 600 },
      { outcome: 'answered', score: 562 },
      { outcome: 'timed_out', score: 0 },
      { outcome: 'timed_out', score: 0 },
    ],
  }

  const open = renderStorefront()
  assert.match(open, /OTVORENO/)
  assert.match(open, /Uđi u trgovinu/)
  assert.match(open, /src="\/scenes\/optimized\/store-desktop-closed\.jpg"/)
  assert.match(open, /srcSet="\/scenes\/optimized\/store-mobile-closed\.jpg"/)
  assert.match(open, /class="store-door-hotspot"/)
  assert.doesNotMatch(open, /store-exterior\.png/)

  const loading = renderStorefront({ challengeLoading: true, canStart: false })
  assert.match(loading, /Provjeravamo dostupnost izazova/)
  assert.match(loading, /class="store-door-hotspot"[^>]*disabled=""/)

  const unfinished = renderStorefront({ timedDaily: started })
  assert.match(unfinished, /Nastavi kupovinu/)
  assert.match(unfinished, /1\/5 artikala skenirano/)

  const completed = renderStorefront({ timedDaily: finished })
  assert.match(completed, /ZATVORENO/)
  assert.doesNotMatch(completed, /Današnja kupovina završena/)
  assert.match(completed, /class="store-door-hotspot"[^>]*disabled=""/)
  const confirmedCompleted = renderStorefront({
    timedDaily: finished,
    completedResultConfirmed: true,
    completedEarnings: 2162,
  })
  assert.match(confirmedCompleted, /store-completed-notice-object/)
  assert.match(confirmedCompleted, /Današnja kupovina završena!/)
  assert.match(confirmedCompleted, /2\.162,00\s*€/)
  assert.match(confirmedCompleted, /Pogledaj račun/)
  assert.doesNotMatch(confirmedCompleted, /class="store-door-hotspot"/)

  const locked = renderStorefront({ timedDaily: started, challengeLocked: true, canStart: false })
  assert.match(locked, /REZERVIRANO/)
  assert.match(locked, /class="store-door-hotspot"[^>]*disabled=""/)
  assert.doesNotMatch(locked, /1\/5 artikala skenirano/)

  const completedOther = renderStorefront({
    challengeLocked: true,
    canStart: false,
    lockState: 'completed-other',
    signedIn: false,
  })
  assert.match(completedOther, /Današnja kupovina je završena/)
  assert.match(completedOther, /Prijavi se na svoj račun/)
  assert.match(completedOther, /Vidimo se sutra/)
  assert.doesNotMatch(completedOther, /store-notice-earnings/)

  const unfinishedOther = renderStorefront({
    challengeLocked: true,
    canStart: false,
    lockState: 'unfinished-other',
  })
  assert.match(unfinishedOther, /Današnja kupovina je započeta/)
  assert.match(unfinishedOther, /Nastavi nakon prijave/)

  const unknownOther = renderStorefront({
    challengeLocked: true,
    canStart: false,
    lockState: 'unknown-other',
  })
  assert.match(unknownOther, /Današnja kupovina povezana je s drugim računom/)
  assert.doesNotMatch(unknownOther, /Današnja kupovina je završena/)

  const error = renderStorefront({ canStart: false, cloudNotice: 'Veza s CIFRA poslužiteljem nije dostupna.' })
  assert.match(error, /VEZA PREKINUTA/)
  assert.match(error, /class="store-door-hotspot"[^>]*disabled=""/)
  assert.match(error, /Veza s CIFRA poslužiteljem nije dostupna/)
})

test('loyalty card keeps highest title distinct from today title and renders supplied account data', () => {
  const markup = renderToStaticMarkup(createElement(
    MemoryRouter,
    null,
    createElement(loyaltyCard.LoyaltyCardDialog, {
      open: true,
      onClose() {},
      onSignOut: async () => {},
      onSaveUsername: async () => {},
      displayName: 'Kupac',
      highestTitle: titles.DAILY_TITLES.find(title => title.id === 'tycoon'),
      todayTitle: titles.DAILY_TITLES.find(title => title.id === 'banker'),
      stats: {
        totalPoints: 5432,
        totalGames: 4,
        currentStreak: 2,
        bestStreak: 5,
        bestScore: 3000,
        exactGuesses: 6,
      },
    }),
  ))

  assert.match(markup, /Današnja titula<\/dt><dd>Bankar/)
  assert.match(markup, /Najviša titula:.*Tajkun/)
  assert.match(markup, /5\.432,00/)
  assert.match(markup, /Dovršene kupovine/)
  assert.match(markup, /Točne procjene/)
  assert.doesNotMatch(markup, /@/)

  const unavailable = renderToStaticMarkup(createElement(
    MemoryRouter,
    null,
    createElement(loyaltyCard.LoyaltyCardDialog, {
      open: true,
      onClose() {},
      onSignOut: async () => {},
      onSaveUsername: async () => {},
      displayName: null,
      highestTitle: null,
      todayTitle: null,
      stats: null,
    }),
  ))
  assert.match(unavailable, /Učitavamo podatke računa/)
  assert.match(unavailable, /Današnja titula<\/dt><dd>—/)
})

test('authenticated navigation shows the highest earned title without earnings', () => {
  const markup = renderToStaticMarkup(createElement(
    MemoryRouter,
    null,
    createElement(sceneNavigation.SceneNavigation, {
      state: { daily: { date: '2026-11-29' }, currentStreak: 3, totalPoints: 12345 },
      signedIn: true,
      hasServerAccountData: true,
      displayName: 'iva',
      highestTitle: titles.DAILY_TITLES.find(title => title.id === 'banker'),
      soundEnabled: true,
      onSoundToggle() {},
      howOpen: false,
      onHow() {},
      onAccount() {},
      onLoyalty() {},
    }),
  ))

  assert.match(markup, /Najviša titula: Bankar/)
  assert.match(markup, /iva/)
  assert.doesNotMatch(markup, /Današnja zarada/)
  assert.doesNotMatch(markup, /2\.450,00\s*€/)
  assert.doesNotMatch(markup, /@/)
})

test('results navigation omits earnings and keeps one streak indicator', () => {
  const markup = renderToStaticMarkup(createElement(
    MemoryRouter,
    { initialEntries: ['/rezultat'] },
    createElement(sceneNavigation.SceneNavigation, {
      state: {
        daily: { date: '2026-11-29' },
        timedDaily: { date: '2026-11-29', completed: true, questions: Array(5).fill({ outcome: 'answered' }) },
        currentStreak: 3,
      },
      signedIn: false,
      hasServerAccountData: false,
      displayName: null,
      highestTitle: null,
      soundEnabled: true,
      onSoundToggle() {},
      howOpen: false,
      onHow() {},
      onAccount() {},
      onLoyalty() {},
    }),
  ))

  assert.match(markup, /navbar-scene-results/)
  assert.doesNotMatch(markup, /Današnja zarada/)
  assert.doesNotMatch(markup, /2\.162,00\s*€/)
  assert.match(markup, /aria-label="Isključi zvučne efekte"/)
  assert.equal((markup.match(/class="streak-badge"/g) ?? []).length, 1)
  assert.doesNotMatch(markup, /Današnji rezultat/)
  assert.doesNotMatch(markup, /class="logo"/)
})

test('statistics navigation has one streak indicator in desktop and mobile menu markup', () => {
  const markup = renderToStaticMarkup(createElement(
    MemoryRouter,
    { initialEntries: ['/statistika'] },
    createElement(sceneNavigation.SceneNavigation, {
      state: { daily: { date: '2026-11-29' }, currentStreak: 3 },
      signedIn: false,
      hasServerAccountData: false,
      displayName: null,
      highestTitle: null,
      soundEnabled: true,
      onSoundToggle() {},
      howOpen: false,
      onHow() {},
      onAccount() {},
      onLoyalty() {},
    }),
  ))

  assert.equal((markup.match(/class="streak-badge"/g) ?? []).length, 1)
  assert.doesNotMatch(markup, /class="nav-mobile-streak"/)
})

function finalResultState(scores, outcomes, itemNames = []) {
  const questions = scores.map((score, index) => ({
    position: index + 1,
    questionId: `final-${index + 1}`,
    question: `Pitanje ${index + 1}`,
    itemName: itemNames[index] ?? `Artikl ${index + 1}`,
    category: 'Namirnice',
    unit: 'komad',
    location: 'Hrvatska',
    outcome: outcomes[index],
    startedAt: '2026-11-29T10:00:00.000Z',
    deadlineAt: '2026-11-29T10:00:20.000Z',
    serverNow: null,
    guess: outcomes[index] === 'timed_out' ? null : 10,
    actualPrice: 10,
    score,
    explanation: null,
    sourceName: 'Provjereni izvor',
    sourceUrl: 'https://example.test/price',
  }))
  return {
    daily: { date: '2026-11-29', completed: true },
    timedDaily: { date: '2026-11-29', completed: true, isDemo: false, questions },
    currentStreak: 2,
    bestStreak: 5,
  }
}

function renderFinalResults(state, { isGuest = true, resultConfirmed = true } = {}) {
  return renderToStaticMarkup(createElement(
    MemoryRouter,
    null,
    createElement(app.TimedResults, {
      state,
      syncStatus: 'synced',
      syncMessage: '',
      onRetrySync() {},
      customerLabel: isGuest ? 'Gost' : 'Kupac',
      isGuest,
      onAccount() {},
      animateCompletion: false,
      onCompletionAnimationEnd() {},
      resultConfirmed,
      resultLoading: false,
      resultMessage: '',
    }),
  ))
}

test('confirmed final results keep authoritative earnings and guest actions consistent', () => {
  const state = finalResultState([1000, 600, 562, 0, 0], ['answered', 'answered', 'answered', 'timed_out', 'timed_out'])
  const markup = renderFinalResults(state)

  assert.match(markup, /Kupovina završena!/)
  assert.match(markup, /2\.162,00\s*€/)
  assert.match(markup, /Maksimalno moguće: 5\.000,00\s*€/)
  assert.match(markup, /Ukupna virtualna zarada/)
  assert.match(markup, /Završni račun/)
  assert.equal((markup.match(/final-receipt-item"/g) ?? []).length, 5)
  assert.equal((markup.match(/Provjereni izvor/g) ?? []).length, 5)
  assert.match(markup, /Spremi napredak registracijom/)
  assert.match(markup, /Podijeli rezultat/)
  assert.match(markup, /Napusti trgovinu/)
  assert.match(markup, /href="https:\/\/example\.test\/price"/)
  assert.match(markup, /Tvoja procjena.{0,100}Vrijeme isteklo/)
  assert.doesNotMatch(markup, /class="logo"/)

  const authenticated = renderFinalResults(state, { isGuest: false })
  assert.doesNotMatch(authenticated, /Spremi napredak registracijom/)
})

test('zero and perfect final results preserve title boundaries and timeout semantics', () => {
  const zero = renderFinalResults(finalResultState(Array(5).fill(0), Array(5).fill('timed_out')))
  assert.match(zero, /0,00\s*€/)
  assert.match(zero, /Još 500 € do titule Kupac na slijepo/)
  assert.match(zero, /Prosječna pogreška\.<\/dt><dd>—/)
  assert.doesNotMatch(zero, /<dt>Procjena<\/dt>/)

  const perfect = renderFinalResults(finalResultState(Array(5).fill(1000), Array(5).fill('answered')), { isGuest: false })
  assert.match(perfect, /5\.000,00\s*€/)
  assert.match(perfect, /Kralj CIFRE/)
  assert.match(perfect, /Maksimalna titula dosegnuta/)
  assert.doesNotMatch(perfect, /Spremi napredak registracijom/)

  const unconfirmed = renderFinalResults(finalResultState(Array(5).fill(1000), Array(5).fill('answered')), {
    resultConfirmed: false,
  })
  assert.match(unconfirmed, /Rezultat još nije potvrđen/)
  assert.doesNotMatch(unconfirmed, /5\.000,00\s*€/)
})

test('checkout receipt retains verified source and never invents timeout guesses', () => {
  const question = {
    position: 2,
    questionId: 'receipt-fixture',
    question: 'Koliko košta maslinovo ulje?',
    itemName: 'Ekstra djevičansko maslinovo ulje 750 ml',
    category: 'Namirnice',
    unit: 'komad',
    location: 'Hrvatska',
    outcome: 'answered',
    startedAt: '2026-11-25T10:00:00.000Z',
    deadlineAt: '2026-11-25T10:00:20.000Z',
    serverNow: null,
    guess: 8.5,
    actualPrice: 8.99,
    score: 920,
    explanation: null,
    sourceName: 'Trgovina primjer',
    sourceUrl: 'https://example.test/cijena',
  }
  const receipt = createElement(checkoutComponents.CheckoutReceipt, {
    question,
    date: '2026-11-25',
    customerLabel: 'Iva',
    animate: false,
    printSequence: 0,
  })
  const answeredMarkup = renderToStaticMarkup(receipt)
  assert.match(answeredMarkup, /Procjena/)
  assert.match(answeredMarkup, /Stvarna cijena/)
  assert.match(answeredMarkup, /Razlika/)
  assert.match(answeredMarkup, /Pogreška %/)
  assert.match(answeredMarkup, /Virtualna zarada/)
  assert.match(answeredMarkup, /Kupac<\/dt><dd>Iva/)
  assert.match(answeredMarkup, /Trgovina primjer/)
  assert.match(answeredMarkup, /href="https:\/\/example\.test\/cijena"/)

  const timeoutMarkup = renderToStaticMarkup(createElement(checkoutComponents.CheckoutReceipt, {
    question: { ...question, outcome: 'timed_out', guess: null },
    date: '2026-11-25',
    animate: false,
    printSequence: 0,
  }))
  assert.match(timeoutMarkup, /Vrijeme isteklo/)
  assert.doesNotMatch(timeoutMarkup, /Procjena/)
})

test('checkout printer owns receipt and mobile next action while register remains interactive', () => {
  const basketMarkup = renderToStaticMarkup(createElement(checkoutComponents.ShoppingBasketSummary, {
    position: 3,
    completedCount: 2,
  }))
  assert.equal((basketMarkup.match(/role="listitem"/g) ?? []).length, 5)
  assert.match(basketMarkup, /Artikl 1: skeniran/)
  assert.match(basketMarkup, /Artikl 3: trenutni/)
  assert.match(basketMarkup, /Artikl 5: na čekanju/)

  const receipt = createElement('article', null, 'Ispisani račun')
  const printerMarkup = renderToStaticMarkup(createElement(checkoutComponents.ReceiptPrinter, {
    outcome: 'answered',
    receipt,
    nextAction: { label: 'Sljedeći artikl', onClick() {} },
  }))
  assert.match(printerMarkup, /class="checkout-receipt-printer has-receipt"/)
  assert.match(printerMarkup, /Ispisani račun/)
  assert.match(printerMarkup, /Sljedeći artikl/)

  const registerMarkup = renderToStaticMarkup(createElement(cashRegister.CashRegister, {
    value: '8,50',
    disabled: true,
    pending: false,
    error: '',
    statusMessage: '',
    resolvedOutcome: 'answered',
    resolvedAction: { label: 'Sljedeći artikl', onClick() {} },
    onChange() {},
    onSubmit() {},
  }))
  assert.match(registerMarkup, /data-resolved="true"/)
  assert.match(registerMarkup, /aria-label="Očisti iznos"/)
  assert.match(registerMarkup, /aria-label="Brojčane tipke"/)
  assert.doesNotMatch(registerMarkup, /cash-printer/)
})

test('checkout navigation presents sound, account, and a single streak indicator without earnings', () => {
  const markup = renderToStaticMarkup(createElement(
    MemoryRouter,
    { initialEntries: ['/igra'] },
    createElement(sceneNavigation.SceneNavigation, {
      state: { daily: { date: '2026-11-29' }, currentStreak: 3, totalPoints: 12345 },
      signedIn: false,
      hasServerAccountData: false,
      displayName: null,
      highestTitle: null,
      soundEnabled: true,
      onSoundToggle() {},
      howOpen: false,
      onHow() {},
      onAccount() {},
      onLoyalty() {},
    }),
  ))

  assert.match(markup, /Početna/)
  assert.match(markup, /Statistika/)
  assert.match(markup, /Kako igrati/)
  assert.doesNotMatch(markup, /Današnja zarada/)
  assert.doesNotMatch(markup, /wallet/)
  assert.match(markup, /aria-label="Isključi zvučne efekte"/)
  assert.match(markup, /aria-label="Prijava"/)
  assert.equal((markup.match(/class="streak-badge"/g) ?? []).length, 1)
  assert.doesNotMatch(markup, /class="logo"/)
})

test('server timed progress retains its deadline across browser refresh', () => {
  installStorage()
  const date = '2026-11-25'
  const startedAt = '2026-11-25T10:00:00.000Z'
  const deadlineAt = '2026-11-25T10:00:20.000Z'
  const state = game.loadState('timed-test', date)
  state.timedDaily = {
    date,
    challengeId: 'challenge-1',
    ruleset: 'timed-v1',
    isDemo: false,
    questions: [{
      position: 1,
      questionId: 'question-1',
      question: 'Koliko košta proizvod?',
      itemName: 'Proizvod',
      category: 'Hrana',
      unit: 'komad',
      location: 'Hrvatska',
      outcome: 'active',
      startedAt,
      deadlineAt,
      serverNow: startedAt,
      guess: null,
      actualPrice: null,
      score: null,
      explanation: null,
    }],
    serverRoundTripMs: 120,
    completed: false,
    updatedAt: Date.now(),
  }

  assert.equal(game.saveState(state, 'timed-test'), true)
  const restored = game.loadState('timed-test', date)
  assert.equal(restored.timedDaily.questions[0].deadlineAt, deadlineAt)
  assert.equal(restored.timedDaily.questions[0].actualPrice, null)
})

test('legacy browser-only timed guest attempts are not restored as playable sessions', () => {
  installStorage()
  globalThis.localStorage.value = JSON.stringify({
    version: 3,
    daily: game.newDaily('2026-11-25'),
    timedDaily: {
      date: '2026-11-25',
      challengeId: null,
      ruleset: 'guest-timed-v1',
      isDemo: true,
      questions: [],
      guestQuestionIds: ['legacy-1', 'legacy-2', 'legacy-3', 'legacy-4', 'legacy-5'],
      serverRoundTripMs: 0,
      completed: false,
      updatedAt: Date.now(),
    },
  })

  const restored = game.loadState('timed-test', '2026-11-25')
  assert.equal(restored.timedDaily, null)
})

test('historical question references survive removal of the bundled question list', () => {
  installStorage()
  const date = '2026-11-24'
  const state = game.newDaily('2026-11-25')
  globalThis.localStorage.value = JSON.stringify({
    version: 3,
    daily: state,
    questionHistory: [{
      date,
      questionIds: ['archived-1', 'archived-2', 'archived-3', 'archived-4', 'archived-5'],
    }],
  })

  const restored = game.loadState('timed-test', '2026-11-25')
  assert.deepEqual(restored.questionHistory[0].questionIds, [
    'archived-1', 'archived-2', 'archived-3', 'archived-4', 'archived-5',
  ])
})

test('browser claim credentials are validated and rotate before expiry', () => {
  const claimId = 'c0a80123-4567-489a-9abc-0123456789ab'
  const token = 'a'.repeat(64)
  const valid = JSON.stringify({ claimId, token, expiresAt: '2027-01-01T00:00:00.000Z' })

  assert.deepEqual(cloud.parseBrowserClaimCredential(valid), {
    claimId,
    token,
    expiresAt: '2027-01-01T00:00:00.000Z',
  })
  assert.equal(cloud.parseBrowserClaimCredential('not-json'), null)
  assert.equal(cloud.parseBrowserClaimCredential(JSON.stringify({ claimId, token: 'bad', expiresAt: valid })), null)
  assert.equal(cloud.shouldRotateBrowserClaim('2026-12-01T00:00:00.000Z', Date.parse('2026-11-25T00:00:00.000Z')), true)
  assert.equal(cloud.shouldRotateBrowserClaim('2026-12-10T00:00:00.000Z', Date.parse('2026-11-25T00:00:00.000Z')), false)
})

test('first browser claim is persisted with its server expiry', async () => {
  installStorage()
  const credential = {
    claim_id: 'c0a80123-4567-489a-9abc-0123456789ab',
    token: 'b'.repeat(64),
    expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
  }
  rpcHandler = async name => name === 'phase4_create_browser_claim'
    ? { data: credential, error: null }
    : { data: null, error: new Error(`Unexpected RPC ${name}`) }

  assert.equal(await cloud.getOrCreateBrowserClaim(), credential.token)
  assert.deepEqual(JSON.parse(localStorage.value), {
    claimId: credential.claim_id,
    token: credential.token,
    expiresAt: credential.expires_at,
  })
})

test('returning browser claim is bound and rotates without changing its reservation identity', async () => {
  installStorage(JSON.stringify({
    claimId: 'c0a80123-4567-489a-9abc-0123456789ab',
    token: 'c'.repeat(64),
    expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
  }))
  rpcHandler = async name => {
    if (name === 'phase4_bind_browser_claim') return { data: true, error: null }
    if (name === 'phase4_rotate_browser_claim') {
      return { data: { claim_id: 'c0a80123-4567-489a-9abc-0123456789ab', token: null, expires_at: JSON.parse(localStorage.value).expiresAt }, error: null }
    }
    return { data: null, error: new Error(`Unexpected RPC ${name}`) }
  }

  const original = JSON.parse(localStorage.value)
  assert.equal(await cloud.getOrCreateBrowserClaim(), original.token)
  assert.equal(rpcCalls[0].args.p_claim_token, original.token)
  assert.equal(rpcCalls[1].args.p_claim_id, original.claimId)
})

test('expired browser claim rotates to a new credential while retaining its claim ID', async () => {
  installStorage(JSON.stringify({
    claimId: 'c0a80123-4567-489a-9abc-0123456789ab',
    token: 'd'.repeat(64),
    expiresAt: '2020-01-01T00:00:00.000Z',
  }))
  const rotatedToken = 'e'.repeat(64)
  const rotatedExpiry = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
  rpcHandler = async name => {
    if (name === 'phase4_bind_browser_claim') return { data: true, error: null }
    if (name === 'phase4_rotate_browser_claim') {
      return { data: { claim_id: 'c0a80123-4567-489a-9abc-0123456789ab', token: rotatedToken, expires_at: rotatedExpiry }, error: null }
    }
    return { data: null, error: new Error(`Unexpected RPC ${name}`) }
  }

  assert.equal(await cloud.getOrCreateBrowserClaim(), rotatedToken)
  const saved = JSON.parse(localStorage.value)
  assert.equal(saved.claimId, 'c0a80123-4567-489a-9abc-0123456789ab')
  assert.equal(saved.token, rotatedToken)
  assert.equal(saved.expiresAt, rotatedExpiry)
})

test('account handoff is consumed only after server-side binding succeeds', async () => {
  installStorage(JSON.stringify({
    claimId: 'c0a80123-4567-489a-9abc-0123456789ab',
    token: 'f'.repeat(64),
    expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
  }), 'h'.repeat(64))
  rpcHandler = async name => {
    if (name === 'phase4_bind_browser_claim') return { data: null, error: new Error('browser_claim_handoff_invalid_or_expired') }
    return { data: null, error: new Error(`Unexpected RPC ${name}`) }
  }

  await assert.rejects(cloud.getOrCreateBrowserClaim(), /browser_claim_handoff_invalid_or_expired/)
  assert.equal(sessionStorage.value, 'h'.repeat(64))
})

test('authorized account transition stores a short-lived handoff for the next identity', async () => {
  const claimId = 'c0a80123-4567-489a-9abc-0123456789ab'
  const token = '7'.repeat(64)
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
  installStorage(JSON.stringify({ claimId, token, expiresAt }))
  const handoff = '8'.repeat(64)
  rpcHandler = async name => {
    if (name === 'phase4_bind_browser_claim') return { data: true, error: null }
    if (name === 'phase4_rotate_browser_claim') {
      return { data: { claim_id: claimId, token: null, expires_at: expiresAt }, error: null }
    }
    if (name === 'phase4_authorize_browser_claim_handoff') return { data: handoff, error: null }
    return { data: null, error: new Error(`Unexpected RPC ${name}`) }
  }

  await cloud.authorizeBrowserClaimHandoff()
  assert.equal(sessionStorage.value, handoff)
  assert.deepEqual(rpcCalls.map(call => call.name), [
    'phase4_bind_browser_claim',
    'phase4_rotate_browser_claim',
    'phase4_authorize_browser_claim_handoff',
  ])
  assert.equal(rpcCalls[2].args.p_claim_id, claimId)
})

test('registered-account browser attempt ownership is recognized as a gameplay restriction', () => {
  assert.equal(cloud.isDailyAttemptOwnedByAnotherAccount({
    message: 'daily_attempt_owned_by_another_account',
  }), true)
  assert.equal(cloud.isDailyAttemptOwnedByAnotherAccount('daily_attempt_owned_by_another_account'), true)
  assert.equal(cloud.isDailyAttemptOwnedByAnotherAccount({
    message: 'Failed to fetch',
  }), false)
  assert.equal(cloud.isDailyAttemptOwnedByAnotherAccount(null), false)
})

test('registered account switching reuses its authorized browser claim and respects ownership denial', async () => {
  const claimId = 'c0a80123-4567-489a-9abc-0123456789ab'
  const claimToken = 'a'.repeat(64)
  const handoffToken = 'b'.repeat(64)
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
  installStorage(JSON.stringify({ claimId, token: claimToken, expiresAt }))
  let bindCount = 0
  rpcHandler = async (name, args) => {
    if (name === 'phase4_bind_browser_claim') {
      bindCount += 1
      assert.equal(args.p_claim_token, claimToken)
      assert.equal(args.p_handoff_token, bindCount === 1 ? null : handoffToken)
      return { data: true, error: null }
    }
    if (name === 'phase4_rotate_browser_claim') {
      return { data: { claim_id: claimId, token: null, expires_at: expiresAt }, error: null }
    }
    if (name === 'phase4_authorize_browser_claim_handoff') return { data: handoffToken, error: null }
    if (name === 'phase4_prepare_browser_attempt') {
      return { data: null, error: { message: 'daily_attempt_owned_by_another_account' } }
    }
    return { data: null, error: { message: `Unexpected RPC ${name}` } }
  }

  await cloud.authorizeBrowserClaimHandoff()
  assert.equal(sessionStorage.value, handoffToken)

  const registeredAccountClaim = await cloud.getOrCreateBrowserClaim()
  assert.equal(registeredAccountClaim, claimToken)
  assert.equal(sessionStorage.value, null)
  await assert.rejects(
    cloud.prepareBrowserAttempt('2026-11-25', registeredAccountClaim),
    error => cloud.isDailyAttemptOwnedByAnotherAccount(error),
  )
  assert.equal(bindCount, 2)
  assert.equal(rpcCalls.some(call => call.name === 'phase4_create_browser_claim'), false)
})

test('availability notice is not duplicated when the error already contains it', () => {
  const message = 'Supabase veza nije dostupna. Sigurna igra trenutačno nije dostupna.'
  assert.equal(cloud.withAvailabilityNotice(message, true), message)
  assert.equal(
    cloud.withAvailabilityNotice('Supabase veza nije dostupna. Provjeri vezu.', true),
    'Supabase veza nije dostupna. Provjeri vezu. Sigurna igra trenutačno nije dostupna.',
  )
  assert.equal(cloud.withAvailabilityNotice(message, false), message)
})

test('stale tab reloads the rotated shared credential instead of replacing its reservation', async () => {
  const claimId = 'c0a80123-4567-489a-9abc-0123456789ab'
  const oldToken = '2'.repeat(64)
  const newToken = '3'.repeat(64)
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
  installStorage(JSON.stringify({ claimId, token: oldToken, expiresAt }))
  rpcHandler = async name => {
    if (name === 'phase4_bind_browser_claim') return { data: true, error: null }
    if (name === 'phase4_rotate_browser_claim' && rpcCalls.filter(call => call.name === name).length === 1) {
      localStorage.value = JSON.stringify({ claimId, token: newToken, expiresAt })
      return { data: null, error: new Error('browser_claim_credential_stale') }
    }
    if (name === 'phase4_rotate_browser_claim') {
      return { data: { claim_id: claimId, token: null, expires_at: expiresAt }, error: null }
    }
    return { data: null, error: new Error(`Unexpected RPC ${name}`) }
  }

  assert.equal(await cloud.getOrCreateBrowserClaim(), newToken)
  assert.equal(rpcCalls.filter(call => call.name === 'phase4_rotate_browser_claim').length, 2)
})

test('stale claim binding retries with the shared rotated credential', async () => {
  const claimId = 'c0a80123-4567-489a-9abc-0123456789ab'
  const oldToken = '4'.repeat(64)
  const newToken = '5'.repeat(64)
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
  installStorage(JSON.stringify({ claimId, token: oldToken, expiresAt }), '6'.repeat(64))
  rpcHandler = async name => {
    if (name === 'phase4_bind_browser_claim' && rpcCalls.filter(call => call.name === name).length === 1) {
      localStorage.value = JSON.stringify({ claimId, token: newToken, expiresAt })
      return { data: null, error: new Error('browser_claim_credential_stale') }
    }
    if (name === 'phase4_bind_browser_claim') return { data: true, error: null }
    if (name === 'phase4_rotate_browser_claim') {
      return { data: { claim_id: claimId, token: null, expires_at: expiresAt }, error: null }
    }
    return { data: null, error: new Error(`Unexpected RPC ${name}`) }
  }

  assert.equal(await cloud.getOrCreateBrowserClaim(), newToken)
  assert.equal(rpcCalls.filter(call => call.name === 'phase4_bind_browser_claim').length, 2)
  assert.equal(rpcCalls[1].args.p_claim_token, newToken)
})

test('browser attempt preparation forwards the server claim and does not fall back locally', async () => {
  installStorage()
  rpcHandler = async name => name === 'phase4_prepare_browser_attempt'
    ? { data: true, error: null }
    : { data: null, error: new Error(`Unexpected RPC ${name}`) }

  await cloud.prepareBrowserAttempt('2026-11-25', '9'.repeat(64))
  assert.deepEqual(rpcCalls, [{
    name: 'phase4_prepare_browser_attempt',
    args: { p_challenge_date: '2026-11-25', p_claim_token: '9'.repeat(64) },
  }])
})
