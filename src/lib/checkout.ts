import type { TimedQuestion } from './game'

export type CheckoutRewardIntensity = 'standard' | 'high' | 'exact'
export type WalletFillLevel = 0 | 1 | 2 | 3 | 4 | 5

export function walletFillLevel(total: number): WalletFillLevel {
  if (!Number.isFinite(total) || total < 0) return 0
  return Math.min(5, Math.max(0, Math.floor(total / 1000))) as WalletFillLevel
}

export interface ConfirmedCheckoutReward {
  amount: number
  fromTotal: number
  total: number
  intensity: CheckoutRewardIntensity
}

export interface TimedResultSummary {
  totalEarnings: number
  exactGuesses: number
  maximumEarningsPercent: number
  averagePercentageError: number | null
}

export function cashRegisterDisplayValue(
  question: Pick<TimedQuestion, 'outcome' | 'guess'>,
  activeValue: string,
): string {
  if (question.outcome === 'timed_out') return ''
  if (question.outcome === 'answered' && question.guess !== null) {
    return question.guess.toFixed(2).replace('.', ',')
  }
  return activeValue
}

export function calculatePercentageError(guess: number | null, actualPrice: number | null): number | null {
  if (guess === null || actualPrice === null || actualPrice <= 0) return null
  return Math.abs(guess - actualPrice) / actualPrice * 100
}

export function summarizeTimedResult(
  questions: readonly Pick<TimedQuestion, 'outcome' | 'guess' | 'actualPrice' | 'score'>[],
): TimedResultSummary {
  const totalEarnings = questions.reduce((total, question) => total + (question.score ?? 0), 0)
  const answered = questions.filter(question => question.outcome === 'answered')
  const percentageErrors = answered
    .map(question => calculatePercentageError(question.guess, question.actualPrice))
    .filter((error): error is number => error !== null)

  return {
    totalEarnings,
    exactGuesses: answered.filter(question =>
      question.guess !== null && question.actualPrice !== null && question.guess === question.actualPrice,
    ).length,
    maximumEarningsPercent: totalEarnings / 50,
    averagePercentageError: percentageErrors.length
      ? percentageErrors.reduce((total, error) => total + error, 0) / percentageErrors.length
      : null,
  }
}

export function confirmedCheckoutReward(
  question: Pick<TimedQuestion, 'outcome' | 'guess' | 'actualPrice' | 'score'>,
  submittedGuess: number,
  fromTotal: number,
  serverTotal: number,
  duplicate = false,
): ConfirmedCheckoutReward | null {
  const amount = question.score
  const confirmedPreviousTotal = serverTotal - (amount ?? 0)
  if (
    duplicate
    ||
    question.outcome !== 'answered'
    || question.guess !== submittedGuess
    || amount === null
    || !Number.isFinite(amount)
    || amount <= 0
    || !Number.isFinite(fromTotal)
    || !Number.isFinite(serverTotal)
    || confirmedPreviousTotal < fromTotal
  ) return null

  return {
    amount,
    fromTotal: confirmedPreviousTotal,
    total: serverTotal,
    intensity: question.guess === question.actualPrice ? 'exact' : amount >= 800 ? 'high' : 'standard',
  }
}
