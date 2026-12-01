import type { HistoryEntry } from './game'

export const MAX_DAILY_EARNINGS = 5000
export const LEDGER_DAYS = 30

export interface LedgerDay {
  date: string
  score: number | null
  accuracy: number | null
  exact: number | null
}

export function shiftDateKey(date: string, days: number) {
  const [year, month, day] = date.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10)
}

export function buildEarningsLedger(history: HistoryEntry[], today: string): LedgerDay[] {
  const resultsByDate = new Map(history.map(entry => [entry.date, entry]))
  const firstDay = shiftDateKey(today, -(LEDGER_DAYS - 1))

  return Array.from({ length: LEDGER_DAYS }, (_, index) => {
    const date = shiftDateKey(firstDay, index)
    const result = resultsByDate.get(date)
    return {
      date,
      score: result?.score ?? null,
      accuracy: result?.accuracy ?? null,
      exact: result?.exact ?? null,
    }
  })
}
