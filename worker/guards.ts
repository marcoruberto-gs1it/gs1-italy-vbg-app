/*
 * Controlli sulle richieste in arrivo al Worker: provenienza, formato, dimensione, chiave per il limite
 * di richieste e validazione del codice da verificare. Funzioni pure, provate in guards.test.ts.
 */

/** Siti che possono chiamare le API da un altro dominio (CORS). */
export const ALLOWED_ORIGINS = new Set(['https://marcoruberto-gs1it.github.io'])

/** Corpo massimo accettato (byte): un evento di statistica pesa circa 1–2 KB, una verifica meno di 100 byte. */
export const MAX_BODY = 8192

/**
 * Una pagina di un altro sito non può usare le API dal browser dei suoi visitatori (quota del token,
 * costi di Web Risk, statistiche falsate). Senza Origin (curl, server) la richiesta passa: lì valgono
 * solo il limite di richieste e la validazione dei dati.
 */
export function originAllowed(origin: string | null): boolean {
  return origin === null || ALLOWED_ORIGINS.has(origin)
}

/** Solo JSON: un form o un `no-cors` di un altro sito non può inviare questo tipo senza il permesso CORS. */
export function isJson(contentType: string | null): boolean {
  return /^application\/json\s*(;|$)/i.test(contentType ?? '')
}

/**
 * Chiave per il limite di richieste. IPv4: l'indirizzo. IPv6: il prefisso /64, perché un solo
 * dispositivo dispone di solito di tutto il /64 e potrebbe cambiare indirizzo a ogni richiesta.
 */
export function limitKey(ip: string | null): string {
  if (!ip) return 'anonimo'
  if (!ip.includes(':')) return ip
  const [head = '', tail] = ip.toLowerCase().split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const groups = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right]
  return `${groups
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ''))
    .join(':')}::/64`
}

/** Legge il corpo fino a `limit` byte: oltre, null (senza leggere il resto). */
export function readBody(request: Request, limit = MAX_BODY): Promise<string | null> {
  return readLimited(request, limit)
}

/** Corpo di una richiesta o di una risposta, fino a `limit` byte: oltre, null (il resto non si scarica). */
export async function readLimited(message: { headers: Headers; body: ReadableStream<Uint8Array> | null }, limit: number): Promise<string | null> {
  const declared = Number(message.headers.get('Content-Length') ?? '0')
  if (!Number.isFinite(declared) || declared > limit) {
    await message.body?.cancel()
    return null
  }
  if (!message.body) return ''
  const reader = message.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(bytes)
}

/**
 * Caratteri ammessi in una chiave GS1: insieme 82 (General Specifications §7.11, figura 7.11-1) più "#",
 * che compare nel CPID (8010, insieme 39). Lunghezza massima 90, quella degli element string.
 */
const GS1_KEY = /^[!"%&'()*+,\-./0-9:;<=>?A-Z_a-z#]{1,90}$/

/**
 * Corpo di una verifica: sempre un solo codice (niente interrogazioni massive con il token).
 * Restituisce il corpo da inoltrare, riscritto in forma canonica, oppure null se non è valido.
 */
export function vbgBody(text: string): string | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (!Array.isArray(parsed) || parsed.length !== 1) return null
  const [key] = parsed
  return typeof key === 'string' && GS1_KEY.test(key) ? JSON.stringify([key]) : null
}

/** Chiavi GS1 che identificano una persona (GSRN): il valore non si salva nelle statistiche. */
export const PERSONAL_KEYS = new Set(['8017', '8018'])

/*
 * Verifica di un resolver: il Worker interroga un sito scelto dall'utente. Per non diventare un proxy
 * verso qualsiasi indirizzo, accetta solo HTTPS sulla porta standard, nomi di dominio pubblici (niente
 * indirizzi IP, localhost o domini di rete locale) e link con la forma di un GS1 Digital Link.
 */

/** Nomi riservati alle reti locali o ai test (RFC 6761, RFC 8375). */
const PRIVATE_NAMES = /(^|\.)(localhost|local|internal|intranet|lan|home\.arpa|invalid)$/i

/** L'indirizzo, se è HTTPS su un dominio pubblico; altrimenti null. Vale anche per ogni reindirizzamento seguito. */
export function publicHttpsUrl(text: string): URL | null {
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null
  const host = url.hostname
  // IPv6 tra parentesi quadre; IPv4 anche nelle forme abbreviate o esadecimali, che URL normalizza.
  if (host.startsWith('[') || /^[\d.]+$/.test(host) || !host.includes('.') || PRIVATE_NAMES.test(host)) return null
  return url
}

/**
 * Forma di un GS1 Digital Link non compresso (espressione RE1 dello standard GS1 Digital Link URI
 * syntax, con le abbreviazioni come /gtin/): la stessa usata dalla test suite.
 */
const PLAUSIBLE_DL =
  /^https?:(\/\/((([^/?#]*)@)?([^/?#:]*)(:([^/?#]*))?))?([^?#]*)(((\/(01|gtin|8006|itip|8013|gmn|8010|cpid|414|gln|417|party|8017|gsrnp|8018|gsrn|255|gcn|00|sscc|253|gdti|401|ginc|402|gsin|8003|grai|8004|giai)\/)(\d{4}[^/]+)(\/[^/]+\/[^/]+)?[/]?(\?([^?\n]*))?(#([^\n]*))?))/i

/**
 * Corpo di una verifica del resolver: {"url": "https://…"}. Restituisce il link da verificare (senza
 * frammento, nella forma normalizzata), oppure null se non è ammesso.
 */
export function resolverTarget(text: string): string | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  const value = typeof parsed === 'object' && parsed !== null ? (parsed as { url?: unknown }).url : undefined
  if (typeof value !== 'string' || value.length > 2048) return null
  const url = publicHttpsUrl(value.trim())
  if (!url) return null
  url.hash = ''
  return PLAUSIBLE_DL.test(url.href) ? url.href : null
}
