/** Schema esplicito ("https:", "javascript:"), non "www.esempio.it:8080" (nome host seguito dalla porta). */
const SCHEME = /^[a-z][a-z\d+.-]*:(?!\d)/i

/**
 * Indirizzo web sicuro da usare come link, dai dati dichiarati da terzi (es. il registro Verified by GS1).
 * Solo http e https; a un sito scritto senza schema ("www.esempio.it") si aggiunge https.
 * Tutto il resto (javascript:, data:, mailto:, testo libero) → undefined: il link non si mostra.
 */
export function webUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  if (!text || /\s/.test(text)) return undefined
  try {
    const url = new URL(SCHEME.test(text) ? text : `https://${text.replace(/^\/+/, '')}`)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
    // Un nome host senza punto non è un sito pubblico (es. "localhost" o una parola qualsiasi).
    return url.hostname.includes('.') ? url.href : undefined
  } catch {
    return undefined
  }
}
