/*
 * Richieste del Worker al resolver da verificare (vedi resolver.ts): senza seguire i reindirizzamenti,
 * con un tempo massimo, poche alla volta e al massimo PROBE_BUDGET per verifica. Solo HTTPS su domini
 * pubblici, anche per i reindirizzamenti seguiti. Usa solo fetch standard: si prova anche con Node.
 */
import { publicHttpsUrl, readLimited } from './guards'
import { GS1_LINK_TYPES, testResolver, type Outcome, type Probe, type Reply } from './resolver'

const PROBE_TIMEOUT_MS = 8000
/** Richieste per verifica: il piano gratuito di Workers ne ammette 50 per invocazione. */
const PROBE_BUDGET = 46
/**
 * Richieste per i reindirizzamenti dei singoli link. Il resto della verifica ne usa al massimo 19: file di
 * descrizione con 3 reindirizzamenti (4), linkType=linkset e =all con un secondo tentativo ciascuno (4),
 * Accept (2), slash finale (2), linkset, CORS, qualificatore, 400, query, 404, elenco dei tipi di link (7).
 */
const LINK_TESTS = 26
/** Richieste contemporanee: Workers ne apre al massimo 6; il tempo massimo parte quando la richiesta parte davvero. */
const PARALLEL = 5
const MAX_RESPONSE = 256 * 1024
const PROBE_ORIGIN = 'https://example.org'
const PROBE_AGENT = 'GS1-resolver-check/1.0 (GS1 Resolver Test Suite checks)'
const LINK_TYPES_URL = 'https://ref.gs1.org/voc/data/linktypes'

function createProbe(): { probe: Probe; fetchLimited: (url: string) => Promise<Reply | null> } {
  let used = 0
  let active = 0
  const waiting: (() => void)[] = []
  const acquire = () =>
    new Promise<void>((resolve) => {
      if (active < PARALLEL) {
        active++
        resolve()
      } else {
        waiting.push(() => {
          active++
          resolve()
        })
      }
    })
  const release = () => {
    active--
    waiting.shift()?.()
  }

  const probe: Probe = async ({ url, method, headers }) => {
    // Anche gli indirizzi dei reindirizzamenti seguiti (file di descrizione): solo HTTPS su domini pubblici.
    if (!publicHttpsUrl(url)) return { error: 'blocked' }
    if (used >= PROBE_BUDGET) return { error: 'limit' }
    used++
    await acquire()
    try {
      const res = await fetch(url, {
        method,
        headers: { 'User-Agent': PROBE_AGENT, ...headers },
        redirect: 'manual',
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      })
      const reply: Reply = { status: res.status, headers: Object.fromEntries(res.headers) }
      if (method === 'GET') reply.body = (await readLimited(res, MAX_RESPONSE)) ?? undefined
      else await res.body?.cancel()
      return reply
    } catch (error) {
      const name = (error as { name?: string } | null)?.name
      return { error: name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network' }
    } finally {
      release()
    }
  }

  // Elenco dei tipi di link GS1: conta nel limite di richieste come le altre.
  const fetchLimited = async (url: string) => {
    const reply = await probe({ url, method: 'GET', headers: { Accept: 'application/json' } })
    return 'error' in reply ? null : reply
  }
  return { probe, fetchLimited }
}

/** Esegue tutti i controlli sul resolver del link (già validato con resolverTarget). */
export async function checkResolver(target: string): Promise<Outcome[]> {
  const { probe, fetchLimited } = createProbe()
  return testResolver(target, probe, {
    origin: PROBE_ORIGIN,
    maxLinkTests: LINK_TESTS,
    linkTypes: async () => {
      const reply = await fetchLimited(LINK_TYPES_URL)
      try {
        const list = reply && reply.status === 200 ? (JSON.parse(reply.body ?? '') as unknown) : null
        if (list && typeof list === 'object' && !Array.isArray(list)) return new Set(Object.keys(list))
      } catch {
        // Elenco non leggibile: si usa quello incluso nel Worker.
      }
      return GS1_LINK_TYPES
    },
  })
}
