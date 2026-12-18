/*
 * Interpretazione di una scansione GS1.
 * Scomposizione negli AI con la GS1 Barcode Syntax Engine (lo stesso GS1 Barcode Syntax Dictionary
 * usato per la validazione: tutti gli AI ufficiali). Se i dati non sono validi o l'engine non è
 * disponibile si ripiega sul GS1 Digital Link Toolkit, più tollerante, così si vede comunque il
 * contenuto (e il controllo di sintassi segnala l'errore). Accetta GTIN puri, element string con
 * parentesi o FNC1 e URI GS1 Digital Link (anche compressi).
 */
import type { AiValues } from '../vendor/gs1/GS1DigitalLinkToolkit.js'
import { PRIMARY_KEYS, aiLabel, checkDigitOk } from './aiDictionary'
import { readable, type Tone } from './aiFormat'
import { loadSyntaxEngine } from './syntax'
import { lazy } from '../lib/lazy'

export type { Tone }

export type Field = {
  ai: string
  label: string
  value: string
  display: string
  note?: string
  tone?: Tone
}

export type ScanResult = {
  id: string
  raw: string
  format: string
  at: number
  kind: 'gs1' | 'url' | 'text'
  primary?: Field
  fields: Field[]
  digitalLink?: string
  url?: string
  checkDigit?: boolean
  issuer?: string
}

type Toolkit = InstanceType<typeof import('../vendor/gs1/GS1DigitalLinkToolkit.js').default>

export const loadToolkit = lazy<Toolkit>(() => import('../vendor/gs1/GS1DigitalLinkToolkit.js').then(({ default: T }) => new T()))

/**
 * Voci del file GS1 dei prefissi: un prefisso ("800"), un intervallo ("001 – 019") oppure, in un caso,
 * un intervallo con il nome dell'organizzazione dentro un array (["450 - 459 GS1 Japan"]).
 */
export function expandPrefixes(list: { prefix: unknown; mo: string }[]): { prefix: string; mo: string }[] {
  return list.flatMap(({ prefix, mo }) => {
    const text = (Array.isArray(prefix) ? prefix.join(' ') : typeof prefix === 'string' ? prefix : '').trim()
    if (/^\d+$/.test(text)) return [{ prefix: text, mo }]
    const range = /^(\d+)\s*[-–]\s*(\d+)\s*(.*)$/.exec(text)
    if (!range) return []
    const [, from = '', to = '', name = ''] = range
    const [start, end] = [Number(from), Number(to)]
    if (from.length !== to.length || end < start || end - start > 1000) return []
    return Array.from({ length: end - start + 1 }, (_, i) => ({ prefix: String(start + i).padStart(from.length, '0'), mo: name || mo }))
  })
}

const loadPrefixes = lazy(() =>
  import('../vendor/gs1/mo-prefixes.json').then(({ default: list }) =>
    expandPrefixes(list as { prefix: unknown; mo: string }[]).sort((a, b) => b.prefix.length - a.prefix.length),
  ),
)

// Codice numerico ISO 3166 → codice alpha-2 (il nome si calcola nella lingua corrente).
const loadCountries = lazy(() =>
  import('../vendor/gs1/countries.json').then(
    ({ default: list }) => new Map((list as { 'alpha-2': string; 'country-code': string }[]).map((c) => [c['country-code'], c['alpha-2']])),
  ),
)

/** Scarica in anticipo tutto ciò che serve a leggere un codice, così la lettura funziona anche se poi si va offline. */
export function preloadInterpreter() {
  return Promise.all([loadToolkit(), loadPrefixes(), loadCountries()])
}

const GS = String.fromCharCode(29)
const GTIN_RE = /^(\d{8}|\d{12,14})$/
const DL_RE = /^https?:\/\/[^\s/?#]+(\/[^\s?#]*)?\/(01|gtin|8006|itip|8013|gmn|8010|cpid|414|gln|415|payTo|417|party|8017|gsrnp|8018|gsrn|255|gcn|00|sscc|253|gdti|401|ginc|402|gsin|8003|grai|8004|giai)\/\d{4}[^/\s]*/i
const DL_COMPRESSED_RE = /^https?:\/\/[^\s/?#]+(\/[^\s?#]*)?\/[0-9A-Za-z_-]{10,}$/
/** Chiavi con la struttura del GTIN (in 8006 ITIP i primi 14 caratteri sono il GTIN dell'articolo). */
const GTIN_KEYS = new Set(['01', '02', '8006'])

/**
 * Parte della chiave che comincia con il GS1 Company Prefix, saltando le cifre che lo precedono:
 * indicatore del GTIN-14, cifra di estensione dell'SSCC, zero iniziale del GRAI. null se non c'è.
 */
export function companyKey(ai: string, value: string): string | null {
  if (GTIN_KEYS.has(ai)) {
    const key = value.slice(0, 14).padStart(14, '0').slice(1)
    if (!key.startsWith('00000')) return key
    // GTIN-8 (nella forma a 14 cifre): conta il prefisso GS1-8 delle sue prime cifre. Quelli che iniziano
    // per 0 sono velocity code, a circolazione ristretta: nessuna organizzazione li assegna.
    const gtin8 = key.slice(5)
    return gtin8.startsWith('0') ? null : gtin8
  }
  if (ai === '00') return value.padStart(18, '0').slice(1)
  if (ai === '8003') return value.slice(1)
  return value
}

async function issuerFor(ai: string, value: string) {
  const key = companyKey(ai, value)
  if (!key) return undefined
  const prefixes = await loadPrefixes()
  return prefixes.find((entry) => key.startsWith(entry.prefix))?.mo
}

function makeId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function asUrl(text: string) {
  try {
    const url = new URL(text)
    return /^https?:$/.test(url.protocol) ? url.href : undefined
  } catch {
    return undefined
  }
}

/** order: AI nell'ordine del codice (le chiavi di un oggetto JavaScript non lo conservano: "37" finirebbe prima di "02"). */
type Parsed = { values: AiValues; order?: string[]; other: AiValues; url?: string; digitalLink?: string }

/**
 * Scomposizione con la GS1 Barcode Syntax Engine: AI e valori nell'ordine del codice, più il GS1 Digital
 * Link equivalente. null se l'engine rifiuta i dati (es. cifra di controllo errata) o non è disponibile.
 * Accetta AI non in dizionario e non controlla le associazioni tra AI: qui serve leggere, non validare
 * (lo fa checkSyntax, che trova l'engine con le impostazioni normali).
 */
async function viaEngine(input: { ai: string } | { data: string }): Promise<{ values: AiValues; order: string[]; digitalLink?: string } | null> {
  let engine: Awaited<ReturnType<typeof loadSyntaxEngine>>
  try {
    engine = await loadSyntaxEngine()
  } catch {
    return null
  }
  const settings = { permitUnknownAIs: engine.permitUnknownAIs, validateAIassociations: engine.validateAIassociations }
  try {
    engine.permitUnknownAIs = true
    engine.validateAIassociations = false
    if ('ai' in input) engine.aiDataStr = input.ai
    else engine.dataStr = input.data
    const values: AiValues = {}
    const order: string[] = []
    for (const line of engine.hri) {
      const m = line.match(/^\((\d{2,4})\) (.*)$/s)
      if (!m) continue
      const [, ai = '', value = ''] = m
      if (!(ai in values)) order.push(ai)
      values[ai] = value
    }
    let digitalLink: string | undefined
    try {
      digitalLink = engine.getDLuri('https://id.gs1.org')
    } catch {
      digitalLink = undefined // nessuna chiave primaria: niente GS1 Digital Link
    }
    return order.length ? { values, order, digitalLink } : null
  } catch {
    return null
  } finally {
    engine.permitUnknownAIs = settings.permitUnknownAIs
    engine.validateAIassociations = settings.validateAIassociations
  }
}

/** Nomi brevi delle chiavi e dei qualificatori nei GS1 Digital Link (es. /gtin/… al posto di /01/…). */
const DL_NAMES: Record<string, string> = {
  gtin: '01', itip: '8006', gmn: '8013', cpid: '8010', gln: '414', payTo: '415', party: '417', gsrnp: '8017', gsrn: '8018',
  gcn: '255', sscc: '00', gdti: '253', ginc: '401', gsin: '402', grai: '8003', giai: '8004', cpv: '22', lot: '10', ser: '21',
  glnx: '254',
}

/**
 * Lettura tollerante di un GS1 Digital Link che né l'engine né il Toolkit accettano: le coppie
 * /AI/valore del percorso dalla chiave primaria in poi, più gli AI numerici della query.
 */
function looseDigitalLink(href: string): { values: AiValues; order: string[] } | null {
  let parsed: URL
  try {
    parsed = new URL(href)
  } catch {
    return null
  }
  const decode = (text: string) => {
    try {
      return decodeURIComponent(text)
    } catch {
      return text
    }
  }
  const aiOf = (segment: string) => (/^\d{2,4}$/.test(segment) ? segment : DL_NAMES[segment])
  const segments = parsed.pathname.split('/').filter(Boolean).map(decode)
  const start = segments.findIndex((segment) => {
    const ai = aiOf(segment)
    return ai !== undefined && ai in PRIMARY_KEYS
  })
  if (start < 0) return null
  const values: AiValues = {}
  const order: string[] = []
  const add = (ai: string | undefined, value: string | undefined) => {
    if (!ai || value === undefined || value === '' || ai in values) return
    values[ai] = value
    order.push(ai)
  }
  for (let i = start; i + 1 < segments.length; i += 2) add(aiOf(segments[i] ?? ''), segments[i + 1])
  for (const [key, value] of parsed.searchParams) if (/^\d{2,4}$/.test(key)) add(key, value)
  return order.length ? { values, order } : null
}

/** Estrae gli AI dal contenuto, oppure null se non è un dato GS1. */
async function extract(raw: string, manual: boolean): Promise<Parsed | null> {
  const tk = await loadToolkit()
  let text = raw.trim().replace(/^\][A-Za-z]\d/, '')
  if (text.startsWith(GS)) text = text.slice(1)

  if (GTIN_RE.test(text)) {
    const values = { '01': text.padStart(14, '0') }
    return { values, other: {}, digitalLink: (await viaEngine({ ai: `(01)${values['01']}` }))?.digitalLink }
  }

  const url = asUrl(text)
  if (url) {
    let uncompressed: string | null
    try {
      uncompressed = DL_RE.test(url) ? url : DL_COMPRESSED_RE.test(url) ? tk.decompressGS1DigitalLink(url, false, 'https://id.gs1.org') : null
    } catch {
      return null // non è un GS1 Digital Link compresso: un link qualsiasi
    }
    if (!uncompressed) return null
    // Prima l'engine, che conosce tutti gli AI. Il Toolkit serve per gli attributi non GS1 della query
    // e come riserva, ma rifiuta i link con AI che non conosce o con la cifra di controllo errata.
    let toolkit: { GS1: AiValues; other: AiValues } | null = null
    try {
      toolkit = tk.extractFromGS1digitalLink(uncompressed)
    } catch {
      toolkit = null
    }
    const engine = await viaEngine({ data: uncompressed })
    if (engine) return { values: engine.values, order: engine.order, other: toolkit?.other ?? {}, url, digitalLink: engine.digitalLink }
    if (toolkit && Object.keys(toolkit.GS1).length) return { values: toolkit.GS1, other: toolkit.other, url }
    // Dati non validi (es. cifra di controllo errata): gli AI del percorso si mostrano lo stesso e il
    // controllo di sintassi segnala l'errore, invece di trattarlo come un link qualsiasi.
    const loose = looseDigitalLink(uncompressed)
    return loose ? { ...loose, other: {}, url } : null
  }

  const bracketed = /^\(\d{2,4}\)/.test(text)
  const looksGs1 = bracketed || text.includes(GS) || (manual && /^\d{4,}/.test(text))
  if (!looksGs1) return null
  // Dati grezzi del lettore: FNC1 iniziale e separatori GS diventano "^" per l'engine.
  const engine = await viaEngine(bracketed ? { ai: text } : { data: `^${text.replaceAll(GS, '^')}` })
  if (engine) return { values: engine.values, order: engine.order, other: {}, digitalLink: engine.digitalLink }
  // Dati non validi: si mostrano lo stesso. Con le parentesi gli AI si leggono direttamente (anche
  // quelli che il Toolkit non conosce); per i dati grezzi serve la tabella del Toolkit.
  if (bracketed) {
    const pairs = [...text.matchAll(/\((\d{2,4})\)((?:\\\(|[^(])*)/g)].map(([, ai = '', value = '']) => [ai, value.replace(/\\\(/g, '(')] as const)
    const values: AiValues = Object.fromEntries(pairs)
    return pairs.length ? { values, order: [...new Set(pairs.map(([ai]) => ai))], other: {} } : null
  }
  try {
    const values = tk.extractFromGS1elementStrings(text)
    return Object.keys(values).length ? { values, other: {} } : null
  } catch {
    return null
  }
}

export async function interpretScan(raw: string, format: string): Promise<ScanResult> {
  const base = { id: makeId(), raw, format, at: Date.now() }
  const parsed = await extract(raw, format === 'Manuale')

  if (!parsed) {
    const url = asUrl(raw.trim())
    return { ...base, kind: url ? 'url' : 'text', url, fields: [] }
  }

  const countries = await loadCountries()
  const keys = parsed.order ?? Object.keys(parsed.values)
  // Chiave primaria (GTIN, SSCC, GLN…) e i suoi qualificatori, poi gli altri AI nell'ordine del codice.
  const primaryAi = keys.find((ai) => ai in PRIMARY_KEYS)
  const qualifiers = primaryAi ? (PRIMARY_KEYS[primaryAi] ?? []).filter((ai) => ai in parsed.values) : []
  const ordered = [...(primaryAi ? [primaryAi] : []), ...qualifiers, ...keys.filter((ai) => ai !== primaryAi && !qualifiers.includes(ai))]

  const fields: Field[] = ordered.flatMap((ai) => {
    const value = parsed.values[ai]
    return value === undefined ? [] : [{ ai, value, label: aiLabel(ai), ...readable(ai, value, countries) }]
  })

  let digitalLink = parsed.digitalLink
  if (primaryAi && !digitalLink) {
    try {
      digitalLink = (await loadToolkit()).buildGS1digitalLink(parsed.values, false, 'https://id.gs1.org', parsed.other)
    } catch {
      digitalLink = undefined
    }
  }

  const primaryValue = primaryAi ? parsed.values[primaryAi] : undefined
  const primary = primaryAi ? fields[0] : undefined
  return {
    ...base,
    kind: 'gs1',
    primary,
    fields: primary ? fields.slice(1) : fields,
    digitalLink,
    url: parsed.url,
    checkDigit: primaryAi && primaryValue !== undefined ? checkDigitOk(primaryAi, primaryValue) : undefined,
    issuer: primaryAi && primaryValue !== undefined ? await issuerFor(primaryAi, primaryValue) : undefined,
  }
}
