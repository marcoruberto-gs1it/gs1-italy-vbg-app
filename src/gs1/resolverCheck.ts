/*
 * Verifica del resolver di un GS1 Digital Link con i controlli della GS1 Resolver Test Suite
 * (https://ref.gs1.org/test-suites/resolver/). I controlli sull'indirizzo si fanno qui con il GS1 Digital
 * Link Toolkit, come nella suite; quelli che interrogano il resolver li fa il Worker (/api/resolvercheck),
 * perché dal browser non si vedono i reindirizzamenti (vedi worker/resolver.ts).
 */
import { loadToolkit } from './interpret'

export type Status = 'pass' | 'warn' | 'fail' | 'skip'
export type Info = Record<string, string | number>
export type Outcome = { check: string; status: Status; info: Info }

export type ResolverReport = {
  input: string
  /** Link verificato dal Worker (forma normalizzata): solo se l'indirizzo ha superato i controlli. */
  tested?: string
  outcomes: Outcome[]
  /** Il Worker non ha eseguito i controlli: troppe verifiche, servizio non raggiungibile, link rifiutato. */
  failure?: 'busy' | 'unavailable' | 'refused'
}

export type Verdict = {
  /** invalid: non è un GS1 Digital Link valido, il resolver non si interroga. */
  level: 'pass' | 'mostly' | 'partial' | 'fail' | 'invalid'
  pass: number
  warn: number
  fail: number
  skip: number
  /** Percentuale dei controlli superati tra superati e non superati (gli avvisi non contano), come la suite. */
  percent: number
  /** Requisiti senza i quali il resolver non è conforme: file di descrizione e linkset valido. */
  critical: string[]
}

const VBG_BASE = import.meta.env.VITE_VBG_BASE ?? '/api/vbg'
const ENDPOINT = VBG_BASE.replace(/\/api\/vbg\/?$/, '/api/resolvercheck')
/** Il Worker fa fino a una cinquantina di richieste al resolver, ognuna con 8 secondi al massimo. */
const TIMEOUT_MS = 100_000
const SUITE_URL = 'https://ref.gs1.org/test-suites/resolver/'
const STATUSES = new Set<string>(['pass', 'warn', 'fail', 'skip'])
const CRITICAL = ['rdFile', 'validLinkset']

/** Lo stesso link nella test suite ufficiale di GS1 (la suite legge il link dalla query). */
export const suiteLink = (dl: string) => `${SUITE_URL}?${encodeURIComponent(dl)}`

// Espressioni della suite: URI http(s) (W3C POWDER, Jo Rabin) e RE1/RE2 dello standard GS1 Digital Link
// URI syntax (RE1 ammette le abbreviazioni come /gtin/, eliminate dalla versione 1.3.0).
const HTTP_URI = /^((https?):)(\/\/((([^/?#]*)@)?([^/?#:]*)(:([^/?#]*))?))?([^?#]*)(\?([^#]*))?(#(.*))?/i
const PLAUSIBLE_DL =
  /^https?:(\/\/((([^/?#]*)@)?([^/?#:]*)(:([^/?#]*))?))?([^?#]*)(((\/(01|gtin|8006|itip|8013|gmn|8010|cpid|414|gln|417|party|8017|gsrnp|8018|gsrn|255|gcn|00|sscc|253|gdti|401|ginc|402|gsin|8003|grai|8004|giai)\/)(\d{4}[^/]+)(\/[^/]+\/[^/]+)?[/]?(\?([^?\n]*))?(#([^\n]*))?))/i
const PLAUSIBLE_DL_NO_ALPHAS =
  /^https?:(\/\/((([^/?#]*)@)?([^/?#:]*)(:([^/?#]*))?))?([^?#]*)(((\/(01|8006|8013|8010|414|417|8017|8018|255|00|253|401|402|8003|8004)\/)(\d{4}[^/]+)(\/[^/]+\/[^/]+)?[/]?(\?([^?\n]*))?(#([^\n]*))?))/i

type Toolkit = Awaited<ReturnType<typeof loadToolkit>>

/**
 * Controlli sull'indirizzo, senza richieste di rete: è un URL, usa HTTPS, ha la sintassi di un GS1
 * Digital Link ed è valido (una sola chiave primaria, con la cifra di controllo corretta).
 * target: il link da far verificare al Worker, sempre in https (il resolver deve rispondere in HTTPS).
 */
export function addressChecks(input: string, tk: Toolkit): { outcomes: Outcome[]; target?: string } {
  const dl = input.trim()
  const parts = HTTP_URI.exec(dl)
  const scheme = parts?.[2]?.toLowerCase()
  const isUrl = Boolean(scheme) && (parts?.[4] ?? '').includes('.')
  const https = scheme === 'https'
  const plausible: Status = PLAUSIBLE_DL_NO_ALPHAS.test(dl) ? 'pass' : PLAUSIBLE_DL.test(dl) ? 'warn' : 'fail'

  let valid: Status = 'fail'
  const validInfo: Info = {}
  if (plausible !== 'fail') {
    try {
      const { GS1, other } = tk.extractFromGS1digitalLink(dl)
      tk.buildStructuredArray(GS1, other)
      // Dalla versione 1.4.0 dello standard il GTIN va scritto con 14 cifre.
      const gtin = GS1['01']
      const short = gtin !== undefined && !new RegExp(`/(01|gtin)/${gtin}(?=[/?#]|$)`, 'i').test(dl)
      valid = short ? 'warn' : 'pass'
      if (short) validInfo.gtin = gtin
    } catch (error) {
      validInfo.reason = (error instanceof Error ? error.message : String(error)).replace(/\s+/g, ' ').trim().slice(0, 200)
    }
  }

  const outcomes: Outcome[] = [
    { check: 'isURL', status: isUrl ? 'pass' : 'fail', info: {} },
    { check: 'isHttps', status: https ? 'pass' : 'warn', info: isUrl && !https ? { upgraded: 1 } : {} },
    { check: 'plausibleDL', status: plausible, info: {} },
    { check: 'validDL', status: valid, info: validInfo },
  ]
  if (!isUrl || valid === 'fail') return { outcomes }
  return { outcomes, target: https ? dl : dl.replace(/^http:/i, 'https:') }
}

/** Risposta del Worker, controllata: arriva dalla rete. */
export function parseReply(data: unknown): { url: string; results: Outcome[] } | null {
  if (typeof data !== 'object' || data === null) return null
  const { url, results } = data as { url?: unknown; results?: unknown }
  if (typeof url !== 'string' || !Array.isArray(results)) return null
  const outcomes: Outcome[] = []
  for (const item of results.slice(0, 200)) {
    if (typeof item !== 'object' || item === null) continue
    const { check, status, info } = item as { check?: unknown; status?: unknown; info?: unknown }
    if (typeof check !== 'string' || typeof status !== 'string' || !STATUSES.has(status)) continue
    const clean: Info = {}
    if (typeof info === 'object' && info !== null) {
      for (const [key, value] of Object.entries(info)) {
        if (typeof value === 'number' && Number.isFinite(value)) clean[key] = value
        else if (typeof value === 'string') clean[key] = value.slice(0, 2048)
      }
    }
    outcomes.push({ check, status: status as Status, info: clean })
  }
  return { url, results: outcomes }
}

export async function checkResolver(input: string): Promise<ResolverReport> {
  const { outcomes, target } = addressChecks(input, await loadToolkit())
  if (!target) return { input, outcomes }
  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: target }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (res.status === 429) return { input, outcomes, failure: 'busy' }
    if (res.status === 400) return { input, outcomes, failure: 'refused' }
    const reply = res.ok ? parseReply(await res.json()) : null
    if (!reply) return { input, outcomes, failure: 'unavailable' }
    return { input, tested: reply.url, outcomes: [...outcomes, ...reply.results] }
  } catch {
    return { input, outcomes, failure: 'unavailable' }
  }
}

/** Esito complessivo, con le soglie della suite (resultSummary). */
export function verdict(report: ResolverReport): Verdict {
  const count = (status: Status) => report.outcomes.filter((o) => o.status === status).length
  const pass = count('pass')
  const fail = count('fail')
  const ratio = pass + fail ? (100 * pass) / (pass + fail) : 0
  const critical = report.outcomes.filter((o) => CRITICAL.includes(o.check) && o.status !== 'pass').map((o) => o.check)
  const invalid = report.outcomes.some((o) => (o.check === 'isURL' || o.check === 'validDL') && o.status === 'fail')
  const level: Verdict['level'] = invalid ? 'invalid' : critical.length ? 'fail' : ratio === 100 ? 'pass' : ratio > 60 ? 'mostly' : 'partial'
  return { level, pass, warn: count('warn'), fail, skip: count('skip'), percent: Math.round(ratio), critical }
}
