const maximumInputLength = 13

export function editCashRegisterInput(value: string, key: string): string {
  if (key === 'clear' || key === 'Delete' || key === 'Escape') return ''
  if (key === 'backspace' || key === 'Backspace') return value.slice(0, -1)
  if (key === 'decimal' || key === ',' || key === '.') {
    if (value.includes(',')) return value
    return `${value || '0'},`
  }
  if (!/^\d$/.test(key) || value.length >= maximumInputLength) return value
  return `${value}${key}`
}

export function normalizeCashRegisterInput(value: string): string {
  return value.replaceAll('.', ',').slice(0, maximumInputLength)
}
