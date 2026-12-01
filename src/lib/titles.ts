export type DailyTitleStyle = 'coin' | 'market' | 'ledger' | 'merchant' | 'cash' | 'gem' | 'academic' | 'champion' | 'royal'

export interface DailyTitle {
  id: string
  name: string
  minScore: number
  maxScore: number
  icon: string
  description: string
  style: DailyTitleStyle
}

export const DAILY_TITLES: readonly DailyTitle[] = [
  { id: 'kuna-counter', name: 'Još računaš u kunama', minScore: 0, maxScore: 499, icon: '🪙', description: 'Euro je stigao, ali preračunavanje još traje.', style: 'coin' },
  { id: 'blind-shopper', name: 'Kupac na slijepo', minScore: 500, maxScore: 999, icon: '🛒', description: 'Košarica je puna, a procjena je bila više osjećaj nego matematika.', style: 'market' },
  { id: 'bargain-hunter', name: 'Lovac na akcije', minScore: 1000, maxScore: 1499, icon: '🏷️', description: 'Crveni natpis „akcija” vidiš i kroz zatvorene oči.', style: 'market' },
  { id: 'household-economist', name: 'Kućni ekonomist', minScore: 1500, maxScore: 1999, icon: '🧮', description: 'Obiteljski budžet upravo je malo mirnije uzdahnuo.', style: 'ledger' },
  { id: 'entrepreneur', name: 'Poduzetnik', minScore: 2000, maxScore: 2499, icon: '💼', description: 'Dobro posluješ, ali još ima prostora za zaradu!', style: 'merchant' },
  { id: 'banker', name: 'Bankar', minScore: 2500, maxScore: 2999, icon: '💰', description: 'Novac ti se množi brže nego red na blagajni.', style: 'cash' },
  { id: 'tycoon', name: 'Tajkun', minScore: 3000, maxScore: 3499, icon: '💎', description: 'Već razmišljaš o vlastitom odjelu za luksuzne namirnice.', style: 'gem' },
  { id: 'price-doctor', name: 'Doktor za cijene', minScore: 3500, maxScore: 3999, icon: '🎓', description: 'Dijagnoza: akutno dobro pogađanje cijena.', style: 'academic' },
  { id: 'millionaire', name: 'Milijunaš', minScore: 4000, maxScore: 4999, icon: '🏆', description: 'Blagajna te vidi i odmah zove voditelja smjene.', style: 'champion' },
  { id: 'cifra-king', name: 'Kralj CIFRE', minScore: 5000, maxScore: 5000, icon: '👑', description: 'Pet tisuća eura! Čak i blagajna ti plješće.', style: 'royal' },
]

export interface DailyTitleProgress {
  earned: DailyTitle
  next: DailyTitle | null
  percentToNext: number | null
  remaining: number | null
}

export function dailyTitleProgress(score: number): DailyTitleProgress | null {
  if (!Number.isInteger(score) || score < 0 || score > 5000) return null

  const earnedIndex = DAILY_TITLES.findIndex(title => score >= title.minScore && score <= title.maxScore)
  if (earnedIndex < 0) return null

  const earned = DAILY_TITLES[earnedIndex]
  const next = DAILY_TITLES[earnedIndex + 1] ?? null
  if (!next) return { earned, next: null, percentToNext: null, remaining: null }

  const distance = next.minScore - earned.minScore
  return {
    earned,
    next,
    percentToNext: (score - earned.minScore) / distance * 100,
    remaining: next.minScore - score,
  }
}

export function highestEarnedTitle(totalGames: number, bestDailyScore: number): DailyTitle | null {
  if (totalGames <= 0) return null
  return dailyTitleProgress(bestDailyScore)?.earned ?? null
}
