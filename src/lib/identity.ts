export interface PublicProfile {
  username: string
  display_name: string | null
}

export function normalizeUsername(value: string) {
  return value.trim()
}

export function usernameValidationMessage(value: string) {
  const username = normalizeUsername(value)
  if (!username) return 'Unesi korisničko ime.'
  if (username.length < 3 || username.length > 32) return 'Korisničko ime mora imati od 3 do 32 znaka.'
  if (!/^[A-Za-z0-9_-]+$/.test(username)) return 'Koristi slova engleske abecede, brojeve, crticu ili podvlaku.'
  return ''
}

function safePublicName(value: unknown) {
  if (typeof value !== 'string') return null
  const name = value.trim()
  if (!name || name.length > 32 || name.includes('@')) return null
  if (Array.from(name).some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) return null
  return name
}

export function publicPlayerName(
  user: { id: string; is_anonymous?: boolean; user_metadata?: Record<string, unknown> } | null,
  profile: PublicProfile | null,
) {
  if (!user || user.is_anonymous) return null

  const metadata = user.user_metadata
  const generatedSuffix = `-${user.id.slice(0, 8).toLowerCase()}`
  const candidates = [
    profile?.username,
    metadata?.username,
    profile?.display_name,
    metadata?.display_name,
  ]
  for (const candidate of candidates) {
    const name = safePublicName(candidate)
    if (name && !name.toLowerCase().endsWith(generatedSuffix)) return name
  }

  return null
}
