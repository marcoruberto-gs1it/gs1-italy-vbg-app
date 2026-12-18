/*
 * Verifica di un resolver GS1 Digital Link con i controlli della GS1 Resolver Test Suite
 * (https://github.com/gs1/GS1DL-resolver-testsuite, Apache-2.0, pubblicata su
 * https://ref.gs1.org/test-suites/resolver/). La suite fa le richieste HTTP da un server (tester.php),
 * perché dal browser non si leggono i reindirizzamenti: qui le fa il Worker.
 *
 * Stessi controlli, stesse richieste (metodo, intestazioni, parametri) e stessi criteri di esito della
 * suite. Differenze volute, segnate nel codice con "Suite:":
 * - gli schemi JSON sono verificati da schemas.ts (nei Worker non si compilano validatori);
 * - la versione HTTP non è leggibile da un Worker: resta un avviso, come nella suite quando non la rileva;
 * - il file di descrizione la suite lo legge dal browser: senza CORS risulta assente. Qui si legge dal
 *   server e senza CORS il controllo non è superato lo stesso, ma con il motivo esatto;
 * - alcuni errori della suite sono corretti (es. parametri ripetuti nell'indirizzo, Accept: undefined).
 * I controlli sull'indirizzo (è un URL, HTTPS, sintassi e validità del Digital Link) li fa l'app, che ha
 * il GS1 Digital Link Toolkit: al Worker arrivano solo link che li hanno già superati.
 * Le richieste passano da `probe`: i test usano un resolver simulato.
 */
import { descriptionFileErrors, linksetErrors } from './schemas'

export type Status = 'pass' | 'warn' | 'fail' | 'skip'

export type Check =
  | 'basicWalkUp'
  | 'tlsOK'
  | 'rdFile'
  | 'httpVersion'
  | 'corsCheck'
  | 'methodsCheck'
  | 'reportWith400'
  | 'noErrorWith200'
  | 'trailingSlash'
  | 'legacyLinkHeaders'
  | 'qsPassedOn'
  | 'ltLinksetNoRedirect'
  | 'ltAllNoRedirect'
  | 'ltAcceptHeader'
  | 'validLinkset'
  | 'linksetJsonldCheck'
  | 'declaredContentType'
  | 'defaultLinkExists'
  | 'singleDefaultLink'
  | 'defaultTarget'
  /** Un solo link per il tipo: il resolver deve reindirizzare lì. */
  | 'loFor'
  /** Più link per il tipo, con attributi diversi: si chiede ognuno con i suoi attributi. */
  | 'loVariant'
  /** Più link con gli stessi attributi: il resolver non può scegliere e deve rispondere 300. */
  | 'loMultipleChoice'
  | 'singleMultiLink'
  | 'linkTypesDefined'
  | 'specificLinkTypeNotFound'

/** Dettagli per il messaggio: richiesta fatta, codice HTTP, indirizzi attesi e ottenuti… */
export type Info = Record<string, string | number>
export type Outcome = { check: Check; status: Status; info?: Info }

export type Method = 'HEAD' | 'GET' | 'OPTIONS'
export type ProbeRequest = { url: string; method: Method; headers?: Record<string, string> }
/** Risposta senza reindirizzamenti seguiti; intestazioni con il nome in minuscolo. body solo per GET. */
export type Reply = { status: number; headers: Record<string, string>; body?: string }
/** Richiesta non riuscita: tempo scaduto, rete, indirizzo non ammesso, troppe richieste per una verifica. */
export type Failure = { error: 'timeout' | 'network' | 'blocked' | 'limit' }
export type Probe = (request: ProbeRequest) => Promise<Reply | Failure>

export type Options = {
  /** Origin inviato con le richieste (la suite invia sempre il proprio): serve al controllo CORS. */
  origin: string
  /** Richieste massime per i reindirizzamenti dei singoli link: oltre, i controlli risultano non eseguiti. */
  maxLinkTests: number
  /** Elenco dei tipi di link GS1 ratificati (nomi senza prefisso, es. "pip"). */
  linkTypes: () => Promise<ReadonlySet<string>>
}

const LINKSET_TYPE = 'application/linkset+json'
const JSONLD_CONTEXT = 'rel="http://www.w3.org/ns/json-ld#context"'
/** Tipi di link elencati in ref.gs1.org/voc/data/linktypes (dicembre 2026): riserva se l'elenco non si scarica. */
export const GS1_LINK_TYPES: ReadonlySet<string> = new Set(
  ('activityIdeas allergenInfo appDownload backgroundInfo brandHomepageClinical brandHomepagePatient careersInfo certificationInfo ' +
    'consumerHandlingStorageInfo defaultLink defaultLinkMulti dpp eifu epcis epcisRepository epil eventsInfo faqs handledBy hasRetailers ' +
    'homepage ingredientsInfo instructions jws leaveReview locationInfo logisticsInfo loyaltyProgram masterData menuInfo nutritionalInfo ' +
    'openingHoursInfo packagingInfo paymentLink pip productSustainabilityInfo promotion purchaseSuppliesOrAccessories quickStartGuide ' +
    'recallStatus recipeInfo registerProduct registryEntry relatedImage relatedVideo reportFound review safetyInfo scheduleTime serviceInfo ' +
    'smartLabel smpc socialMedia statisticInfo subscribe support sustainabilityInfo traceability tutorial userAgreement verificationService ' +
    'whatsInTheBox').split(' '),
)

const replied = (r: Reply | Failure): r is Reply => !('error' in r)

/** L'indirizzo senza query string (come stripQueryStringFromURL della suite). */
export const stripQuery = (url: string) => url.split('?')[0] ?? url
const noTrailingSlash = (url: string) => url.replace(/\/+$/, '')
const isRedirect = (status: number) => status >= 300 && status < 400

/**
 * Location della risposta. Come nella suite si confronta il valore così com'è; solo un indirizzo relativo
 * (ammesso da HTTP) si completa con quello della richiesta, altrimenti non sarebbe confrontabile.
 */
function locationOf(reply: Reply, requested: string): string | undefined {
  const location = reply.headers.location
  if (!location) return undefined
  if (/^https?:\/\//i.test(location)) return location
  try {
    return new URL(location, requested).href
  } catch {
    return location
  }
}

/** Codice HTTP o errore di rete, per il messaggio. */
function outcomeOf(r: Reply | Failure, url: string, method: Method = 'HEAD'): Info {
  return replied(r) ? { method, url, code: r.status } : { method, url, error: r.error }
}

/**
 * Link con un qualificatore inventato, per verificare che il resolver risalga alla chiave: lotto KL8G per
 * un GTIN, estensione KL8G per un GLN con AI 414. null per le altre chiavi (la suite non fa il controllo).
 */
export function walkUpUrl(dl: string): string | null {
  const url = stripQuery(dl)
  const gtin = /\/(?:01|gtin)\/\d{8,14}(?=\/|$)/i.exec(url)
  if (gtin) return `${url.slice(0, gtin.index + gtin[0].length)}/10/KL8G`
  const gln = /\/(?:414|gln)\/\d{13}(?=\/|$)/i.exec(url)
  if (gln) return `${url.slice(0, gln.index + gln[0].length)}/254/KL8G`
  return null
}

/** Toglie ?linkType=… o &linkType=… (codificato o no) prima di confrontare due indirizzi, come la suite. */
export function stripLinkType(url: string | undefined, linkType: string): string | undefined {
  if (!url) return url
  for (const lt of [linkType, encodeURIComponent(linkType)]) {
    if (url.includes(`?linkType=${lt}`)) return stripQuery(url)
    const amp = url.indexOf(`&linkType=${lt}`)
    if (amp !== -1) return url.slice(0, amp)
  }
  return url
}

/** Le tre forme dei tipi di link GS1 (https://gs1.org/voc/, ref., www.) diventano "gs1:". */
const gs1LinkType = (key: string) => key.replace(/^https:\/\/((ref\.)|(www\.))?gs1\.org\/voc\//i, 'gs1:')

type LinkObject = { href: string; title: string; type?: string; hreflang?: string[]; context?: unknown }
type LinksetItem = Record<string, unknown> & { anchor: string }

/** Attributi che distinguono due link dello stesso tipo (tipo di contenuto, lingue, contesto). */
function attributes(link: LinkObject): Info {
  const info: Info = {}
  if (typeof link.type === 'string' && link.type) info.type = link.type
  if (Array.isArray(link.hreflang) && link.hreflang.length) info.lang = link.hreflang.join(', ')
  const context = Array.isArray(link.context) ? link.context[0] : link.context
  if (context !== undefined && context !== null && context !== '') info.context = String(context)
  return info
}

/** Link con gli stessi attributi: la suite li confronta a coppie, qui si raggruppano (stesso esito). */
const signature = (link: LinkObject) =>
  JSON.stringify([link.type || null, Array.isArray(link.hreflang) && link.hreflang.length ? link.hreflang : null, link.context ?? null])

export async function testResolver(dl: string, probe: Probe, options: Options): Promise<Outcome[]> {
  const base = stripQuery(dl)
  const host = new URL(dl).host
  let reached = false
  // La suite invia sempre il proprio Origin (tester.php).
  const send = async (request: ProbeRequest) => {
    const reply = await probe({ ...request, headers: { Origin: options.origin, ...request.headers } })
    if (replied(reply)) reached = true
    return reply
  }
  const head = (url: string, headers?: Record<string, string>) => send({ url, method: 'HEAD', headers })

  /* ───────── Server ───────── */

  // Suite: lo legge il browser, seguendo i reindirizzamenti. Qui al massimo tre, ognuno ricontrollato da probe.
  // Per il browser serve anche l'intestazione CORS: senza, le app web (e la suite) non leggono il file.
  async function descriptionFile(): Promise<Outcome> {
    let url = `https://${host}/.well-known/gs1resolver`
    for (let hop = 0; ; hop++) {
      const r = await send({ url, method: 'GET', headers: { Accept: 'application/json' } })
      const info = outcomeOf(r, url, 'GET')
      if (!replied(r)) return { check: 'rdFile', status: 'fail', info }
      const next = isRedirect(r.status) ? locationOf(r, url) : undefined
      if (next && hop < 3) {
        url = next
        continue
      }
      if (r.status < 200 || r.status > 299) return { check: 'rdFile', status: 'fail', info }
      let data: unknown
      try {
        data = JSON.parse(r.body ?? '')
      } catch {
        return { check: 'rdFile', status: 'fail', info: { ...info, errors: 'JSON' } }
      }
      const errors = descriptionFileErrors(data)
      if (errors.length) return { check: 'rdFile', status: 'fail', info: { ...info, errors: errors.join('; ') } }
      const allowOrigin = r.headers['access-control-allow-origin']
      if (allowOrigin !== '*' && allowOrigin !== options.origin) return { check: 'rdFile', status: 'fail', info: { ...info, cors: 0 } }
      return { check: 'rdFile', status: 'pass', info }
    }
  }

  async function cors(): Promise<Outcome[]> {
    const r = await send({ url: base, method: 'OPTIONS', headers: { 'Access-Control-Request-Method': 'GET,HEAD,OPTIONS' } })
    const info = outcomeOf(r, base, 'OPTIONS')
    if (!replied(r)) return [{ check: 'corsCheck', status: 'fail', info }, { check: 'methodsCheck', status: 'fail', info }]
    const allowOrigin = r.headers['access-control-allow-origin']
    const methods = r.headers['access-control-allow-methods']
    const allMethods = typeof methods === 'string' && ['GET', 'HEAD', 'OPTIONS'].every((m) => methods.includes(m))
    return [
      { check: 'corsCheck', status: allowOrigin ? 'pass' : 'fail', info: allowOrigin ? { ...info, allowOrigin } : info },
      { check: 'methodsCheck', status: allMethods ? 'pass' : 'fail', info: { ...info, methods: methods ?? '' } },
    ]
  }

  /* ───────── Risposte ───────── */

  async function walkUp(): Promise<Outcome[]> {
    const url = walkUpUrl(dl)
    if (!url) return []
    const r = await head(url)
    return [{ check: 'basicWalkUp', status: replied(r) && r.status !== 404 ? 'pass' : 'fail', info: outcomeOf(r, url) }]
  }

  // Un link non conforme (con /foo in fondo) deve avere la risposta 400, e mai 200.
  async function errorCodes(): Promise<Outcome[]> {
    const url = `${noTrailingSlash(base)}/foo`
    const r = await head(url)
    const info = outcomeOf(r, url)
    if (!replied(r)) return [{ check: 'reportWith400', status: 'fail', info }, { check: 'noErrorWith200', status: 'fail', info }]
    return [
      { check: 'reportWith400', status: r.status === 400 ? 'pass' : 'fail', info },
      { check: 'noErrorWith200', status: r.status !== 200 ? 'pass' : 'fail', info },
    ]
  }

  async function trailingSlash(): Promise<Outcome> {
    const without = noTrailingSlash(base)
    const [a, b] = await Promise.all([head(without), head(`${without}/`)])
    const same = replied(a) && replied(b) && a.status === b.status && locationOf(a, without) === locationOf(b, `${without}/`)
    const info: Info = { url: without }
    if (replied(a)) info.code = a.status
    if (replied(b)) info.codeSlash = b.status
    return { check: 'trailingSlash', status: same ? 'pass' : 'warn', info }
  }

  async function queryString(): Promise<Outcome[]> {
    const url = `${base}?foo=bar`
    const r = await head(url)
    const info = outcomeOf(r, url)
    // Suite: senza risposta "nessun link superfluo" risulterebbe superato; qui non è verificabile.
    if (!replied(r)) return [{ check: 'legacyLinkHeaders', status: 'skip', info }, { check: 'qsPassedOn', status: 'warn', info }]
    const location = locationOf(r, url)
    // La suite cerca nell'intestazione Link i tipi di link GS1 (rel="gs1:…"), che non vanno più elencati lì.
    const legacy = (r.headers.link ?? '').split('",').some((link) => link.includes('rel="gs1:'))
    return [
      { check: 'legacyLinkHeaders', status: legacy ? 'warn' : 'pass', info },
      {
        check: 'qsPassedOn',
        status: location?.includes('foo=bar') ? 'pass' : 'warn',
        info: location ? { ...info, location } : { ...info, redirected: 0 },
      },
    ]
  }

  async function linkTypeNotFound(): Promise<Outcome> {
    const url = `${base}?linkType=gs1:nosuchlt`
    const r = await head(url)
    return { check: 'specificLinkTypeNotFound', status: replied(r) && r.status === 404 ? 'pass' : 'fail', info: outcomeOf(r, url) }
  }

  /* ───────── Come si ottiene il linkset ───────── */

  // Modi che funzionano, per scaricare poi il linkset; location: link meno dettagliato a cui il resolver
  // reindirizza la richiesta (es. dal lotto al solo GTIN), dove si trova il linkset.
  const ways: { linkset?: boolean; all?: boolean; accept?: boolean; location?: string; acceptLocation?: string } = {}

  /**
   * linkType=linkset senza reindirizzamenti. Se il resolver reindirizza a un link meno dettagliato si
   * riprova lì una volta; se non funziona si prova linkType=all (deprecato).
   */
  async function viaLinksetParam(target: string, first: boolean): Promise<Outcome[]> {
    const url = `${stripQuery(target)}?linkType=linkset`
    const r = await head(url)
    const info = outcomeOf(r, url)
    if (replied(r) && r.status === 200) {
      ways.linkset = true
      return [{ check: 'ltLinksetNoRedirect', status: 'pass', info }]
    }
    const location = replied(r) ? locationOf(r, url) : undefined
    if (first && location) {
      if (!target.startsWith(stripQuery(location))) return [{ check: 'ltLinksetNoRedirect', status: 'fail', info: { ...info, location } }]
      ways.location = location
      return viaLinksetParam(location, false)
    }
    return [{ check: 'ltLinksetNoRedirect', status: 'fail', info: location ? { ...info, location } : info }, await viaAllParam(target, true)]
  }

  async function viaAllParam(target: string, first: boolean): Promise<Outcome> {
    const url = `${stripQuery(target)}?linkType=all`
    const r = await head(url)
    const info = outcomeOf(r, url)
    if (replied(r) && r.status === 200) {
      ways.all = true
      // Funziona, ma è deprecato: avviso.
      return { check: 'ltAllNoRedirect', status: 'warn', info }
    }
    const location = replied(r) ? locationOf(r, url) : undefined
    // Suite: qui richiamava l'oggetto del risultato invece della funzione (errore, nessun secondo tentativo).
    if (first && location && target.startsWith(stripQuery(location))) {
      ways.location = location
      return viaAllParam(location, false)
    }
    return { check: 'ltAllNoRedirect', status: 'fail', info: location ? { ...info, location } : info }
  }

  // Suite: la richiesta ha anche ?linkType=all, oltre all'intestazione Accept.
  async function viaAcceptHeader(target: string, first: boolean): Promise<Outcome> {
    const url = `${stripQuery(target)}?linkType=all`
    const r = await head(url, { Accept: LINKSET_TYPE })
    const info: Info = { ...outcomeOf(r, url), accept: LINKSET_TYPE }
    if (replied(r) && r.status === 200) {
      ways.accept = true
      return { check: 'ltAcceptHeader', status: 'pass', info }
    }
    const location = replied(r) ? locationOf(r, url) : undefined
    if (first && location && target.startsWith(stripQuery(location))) {
      ways.acceptLocation = location
      return viaAcceptHeader(location, false)
    }
    return { check: 'ltAcceptHeader', status: 'fail', info: location ? { ...info, location } : info }
  }

  /* ───────── Linkset ───────── */

  async function fetchLinkset(): Promise<{ outcomes: Outcome[]; linkset?: LinksetItem[] }> {
    // Suite: la location non era ripulita dalla query (…?linkType=linkset?linkType=linkset).
    const location = ways.acceptLocation ?? ways.location
    let url = location ? stripQuery(location) : base
    if (!ways.accept) {
      if (ways.linkset) url += '?linkType=linkset'
      else if (ways.all) url += '?linkType=all'
    }
    const r = await send({ url, method: 'GET', headers: { Accept: LINKSET_TYPE } })
    const info: Info = { ...outcomeOf(r, url, 'GET'), accept: LINKSET_TYPE }
    if (!replied(r)) {
      return {
        outcomes: [
          { check: 'validLinkset', status: 'fail', info },
          { check: 'linksetJsonldCheck', status: 'warn', info },
          { check: 'declaredContentType', status: 'fail', info },
        ],
      }
    }
    let data: unknown
    let errors: string[]
    try {
      data = JSON.parse(r.body ?? '')
      errors = linksetErrors(data)
    } catch {
      errors = ['JSON']
    }
    const jsonld = (r.headers.link ?? '').split(',').some((link) => link.includes(JSONLD_CONTEXT) && link.includes('type="application/ld+json"'))
    const contentType = r.headers['content-type'] ?? ''
    const typeStatus: Status = contentType.startsWith(LINKSET_TYPE) ? 'pass' : contentType === 'application/json' ? 'warn' : 'fail'
    return {
      outcomes: [
        { check: 'validLinkset', status: errors.length ? 'fail' : 'pass', info: errors.length ? { ...info, errors: errors.join('; ') } : info },
        { check: 'linksetJsonldCheck', status: jsonld ? 'pass' : 'warn', info },
        { check: 'declaredContentType', status: typeStatus, info: { ...info, contentType } },
      ],
      linkset: errors.length ? undefined : ((data as { linkset: LinksetItem[] }).linkset),
    }
  }

  /**
   * Controlli sui link del linkset: si cercano gli anchor uguali al link verificato e poi, togliendo un
   * qualificatore alla volta, quelli meno dettagliati (dal lotto al GTIN). Per ogni tipo di link vale il
   * livello più dettagliato in cui compare.
   */
  async function linkTests(linkset: LinksetItem[]): Promise<Outcome[]> {
    const outcomes: Outcome[] = []
    const jobs: { describe: Info; check: Check; run: () => Promise<Outcome> }[] = []
    const seen: string[] = []
    let anchored = 0
    let defaultLinks: number | null = null
    let singleMulti = false

    let current = noTrailingSlash(base)
    let segments = new URL(current).pathname.split('/').length
    while (segments > 2) {
      for (const item of linkset) {
        if (item.anchor !== current) continue
        anchored++
        for (const [key, value] of Object.entries(item)) {
          if (key === 'anchor' || key === 'itemDescription' || key === 'description') continue
          const linkType = gs1LinkType(key)
          if (seen.includes(linkType)) continue
          seen.push(linkType)
          const links = value as LinkObject[]
          const [first] = links
          if (linkType === 'gs1:defaultLink') {
            defaultLinks = links.length
            if (links.length === 1 && first?.href) {
              const href = first.href
              jobs.push({ check: 'defaultTarget', describe: { href }, run: () => expectDefault(href) })
            }
          } else if (links.length === 1 && first) {
            // Un solo gs1:defaultLinkMulti non ha senso: serve a scegliere tra più link.
            if (linkType === 'gs1:defaultLinkMulti') singleMulti = true
            else jobs.push({ check: 'loFor', describe: { linkType, href: first.href }, run: () => expectSingle(linkType, first.href) })
          } else if (links.length > 1) {
            const groups = new Map<string, number[]>()
            links.forEach((link, i) => groups.set(signature(link), [...(groups.get(signature(link)) ?? []), i]))
            const ambiguous = new Set([...groups.values()].filter((g) => g.length > 1).flat())
            let multipleChoice = false
            links.forEach((link, i) => {
              const describe: Info = { linkType, ...attributes(link) }
              if (!ambiguous.has(i)) jobs.push({ check: 'loVariant', describe: { ...describe, href: link.href }, run: () => expectVariant(linkType, link) })
              else if (!multipleChoice) {
                // Come la suite: una sola richiesta per tipo di link, si presume che gli altri gruppi si comportino uguale.
                multipleChoice = true
                jobs.push({ check: 'loMultipleChoice', describe, run: () => expect300(linkType, link) })
              }
            })
          }
        }
      }
      current = current.slice(0, current.lastIndexOf('/'))
      current = current.slice(0, current.lastIndexOf('/'))
      segments -= 2
    }

    outcomes.push({ check: 'defaultLinkExists', status: defaultLinks !== null ? 'pass' : 'fail', info: anchored ? {} : { anchored: 0 } })
    if (defaultLinks !== null) outcomes.push({ check: 'singleDefaultLink', status: defaultLinks === 1 ? 'pass' : 'fail', info: { count: defaultLinks } })

    // Oltre il limite di richieste per una verifica i controlli si elencano come non eseguiti.
    const run = jobs.slice(0, options.maxLinkTests)
    const results = await Promise.all(run.map((job) => job.run()))
    outcomes.push(...results, ...jobs.slice(options.maxLinkTests).map((job): Outcome => ({ check: job.check, status: 'skip', info: { ...job.describe, error: 'limit' } })))
    if (singleMulti) outcomes.push({ check: 'singleMultiLink', status: 'warn' })

    // Suite: segnala solo l'ultimo tipo sconosciuto; qui tutti.
    const gs1Types = seen.filter((t) => t.startsWith('gs1:')).map((t) => t.slice(4))
    const known = gs1Types.length ? await options.linkTypes() : new Set<string>()
    const unknown = gs1Types.filter((t) => !known.has(t)).map((t) => `gs1:${t}`)
    outcomes.push({ check: 'linkTypesDefined', status: unknown.length ? 'warn' : 'pass', info: unknown.length ? { unknown: unknown.join(', ') } : {} })
    return outcomes
  }

  // Richiesta semplice (senza query): il resolver deve reindirizzare esattamente al link predefinito.
  async function expectDefault(href: string): Promise<Outcome> {
    const r = await head(base)
    const location = replied(r) ? locationOf(r, base) : undefined
    return { check: 'defaultTarget', status: location === href ? 'pass' : 'fail', info: { ...outcomeOf(r, base), href, location: location ?? '' } }
  }

  async function expectSingle(linkType: string, href: string): Promise<Outcome> {
    const url = `${base}?linkType=${linkType}`
    const r = await head(url)
    const location = replied(r) ? locationOf(r, url) : undefined
    const same = location !== undefined && stripLinkType(location, linkType) === stripLinkType(href, linkType)
    return { check: 'loFor', status: same ? 'pass' : 'fail', info: { ...outcomeOf(r, url), linkType, href, location: location ?? '' } }
  }

  /** Richiesta di un link con i suoi attributi: tipo di contenuto (Accept), lingua (Accept-Language), contesto. */
  function variantRequest(linkType: string, link: LinkObject) {
    const params: string[] = []
    // Il tipo gs1:defaultLinkMulti non si chiede mai esplicitamente.
    if (linkType !== 'gs1:defaultLinkMulti') params.push(`linkType=${encodeURIComponent(linkType)}`)
    const { type, lang, context } = attributes(link)
    if (context !== undefined) params.push(`context=${encodeURIComponent(String(context))}`)
    const headers: Record<string, string> = {}
    // Suite: con un link senza tipo inviava "Accept: undefined".
    if (type !== undefined) headers.Accept = String(type)
    const firstLang = Array.isArray(link.hreflang) ? link.hreflang[0] : undefined
    if (lang !== undefined && firstLang) headers['Accept-Language'] = firstLang
    return { url: params.length ? `${base}?${params.join('&')}` : base, headers }
  }

  async function expectVariant(linkType: string, link: LinkObject): Promise<Outcome> {
    const { url, headers } = variantRequest(linkType, link)
    const r = await head(url, headers)
    const location = replied(r) ? locationOf(r, url) : undefined
    const info: Info = { ...outcomeOf(r, url), linkType, ...attributes(link), href: link.href, location: location ?? '' }
    if (location !== undefined && stripLinkType(location, linkType) === stripLinkType(link.href, linkType)) return { check: 'loVariant', status: 'pass', info }
    // 300: il resolver propone la scelta invece di reindirizzare, non si può verificare il link.
    return { check: 'loVariant', status: replied(r) && r.status === 300 ? 'warn' : 'fail', info }
  }

  async function expect300(linkType: string, link: LinkObject): Promise<Outcome> {
    const { url, headers } = variantRequest(linkType, link)
    const r = await head(url, headers)
    return { check: 'loMultipleChoice', status: replied(r) && r.status === 300 ? 'pass' : 'warn', info: { ...outcomeOf(r, url), linkType, ...attributes(link) } }
  }

  /* ───────── Esecuzione ───────── */

  // Le richieste indipendenti partono insieme (probe ne limita il numero in parallelo).
  const [rdFile, corsOutcomes, walk, errors, slash, query, notFound, linksetParam, acceptHeader] = await Promise.all([
    descriptionFile(),
    cors(),
    walkUp(),
    errorCodes(),
    trailingSlash(),
    queryString(),
    linkTypeNotFound(),
    viaLinksetParam(dl, true),
    viaAcceptHeader(dl, true),
  ])
  const linkset = await fetchLinkset()
  const links = linkset.linkset ? await linkTests(linkset.linkset) : []

  // Ordine della suite.
  return [
    ...walk,
    // Suite: HEAD sulla home del dominio; qui basta una qualsiasi risposta HTTPS dal resolver.
    { check: 'tlsOK', status: reached ? 'pass' : 'fail', info: { host } },
    rdFile,
    // Un Worker non vede la versione HTTP: come nella suite quando non la rileva, un avviso.
    { check: 'httpVersion', status: 'warn', info: { host } },
    ...corsOutcomes,
    ...errors,
    slash,
    ...query,
    ...linksetParam,
    acceptHeader,
    ...linkset.outcomes,
    ...links,
    notFound,
  ]
}
