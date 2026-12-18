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
export async function readBody(request: Request, limit = MAX_BODY): Promise<string | null> {
  const declared = Number(request.headers.get('Content-Length') ?? '0')
  if (!Number.isFinite(declared) || declared > limit) return null
  if (!request.body) return ''
  const reader = request.body.getReader()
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
