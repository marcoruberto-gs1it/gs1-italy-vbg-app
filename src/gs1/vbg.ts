/*
 * Client per l'API Verified by GS1 di GS1 Italy (https://api.vbg.gs1it.org/v2).
 * Il browser chiama `/api/vbg`: il proxy (vite.config.ts) aggiunge il token lato server,
 * perché l'API non abilita il CORS e il token non deve finire nel bundle.
 */

import { lang, locale, t } from '../i18n'
import { lazy } from '../lib/lazy'
import { webUrl } from '../lib/url'
const BASE = import.meta.env.VITE_VBG_BASE ?? '/api/vbg'

export type VbgLink = {
  label: string
  title: string
  href: string
  /** Tipi di link GS1 (link type del vocabolario GS1, es. gs1:pip) che puntano a questo indirizzo. */
  types: string[]
  /** Lingua della pagina (it, en…) quando il titolare la indica. */
  lang?: string
}

export type Licensee = {
  name: string
  /** GS1 Company Prefix (licenza) del titolare. */
  prefix?: string
  mo?: string
  gln?: string
  website?: string
  address?: string
  /** Stato della licenza GS1 come lo riporta Verified by GS1 (es. ACTIVE, INACTIVE), se presente. */
  status?: string
}

export type Verification = {
  state: 'verified' | 'licensed' | 'invalid' | 'error'
  /** Il titolare ha pubblicato tutti i 7 attributi essenziali. */
  complete?: boolean
  recordStatus?: string
  gtin?: string
  name?: string
  brand?: string
  image?: string
  netContent?: string
  /** Codice brick GPC e nome italiano (classificazione GPC pubblicata da GS1 Italy). */
  category?: string
  categoryName?: string
  categorySegment?: string
  countries?: string
  updated?: string
  licensee?: Licensee
  links: VbgLink[]
  /**
   * Tutti gli indirizzi del linkset, di ogni tipo e lingua (i link mostrati sono uno per tipo, nella
   * lingua dell'utente): servono a riconoscere i domini del titolare nei QR Code.
   */
  targets?: string[]
  message?: string
  /** Codice di errore GS1 (es. E039 = numero non assegnato). */
  code?: string
}

type Lang = { language: string; value: string }
type RawLicence = {
  licenseeName: string
  licenceStatus?: string
  status?: string
  licenceKey?: string
  licenseeGLN?: string
  licensingMO?: { moName: string }
  contactPoint?: { website?: string }[]
  address?: Record<string, Lang | string | undefined>
}
type RawLinkTarget = { href: string; title: string; hreflang?: string[]; context?: string[] }
type RawRecord = {
  gtin?: string
  gtinRecordStatus?: string
  keyRecordStatus?: string
  gpcCategoryCode?: string
  brandName?: Lang[]
  productDescription?: Lang[]
  productImageUrl?: Lang[]
  netContent?: { unitCode: string; value: string }[]
  countryOfSaleCode?: { alpha2?: string; numeric: string }[]
  dateUpdated?: string
  isComplete?: boolean
  gs1Licence?: RawLicence
  linkset?: Record<string, RawLinkTarget[] | string>[]
  glnRecords?: { organizationName?: Lang[] }[]
  code?: number
  validationErrors?: { errors: { errorCode: string; message: string }[] }[]
}

/** AI della chiave primaria → endpoint dell'API. */
const endpoints: Record<string, string> = {
  '01': 'gtin',
  '414': 'gln',
  '417': 'gln',
  '00': 'sscc',
  '8003': 'grai',
  '8004': 'giai',
  '8017': 'gsrn',
  '8018': 'gsrn',
  '253': 'gdti',
  '401': 'ginc',
  '402': 'gsin',
  '255': 'gcn',
  '8010': 'cpid',
  '8013': 'gmn',
  '8006': 'itip',
}

export function canVerify(ai: string | undefined) {
  return Boolean(ai && endpoints[ai])
}

/** Messaggi degli errori GS1 più comuni, tradotti al momento dell'uso. */
const errorMessage = (code: string) =>
  ({
    E002: t('La cifra di controllo non è corretta: il numero è stato letto o digitato male.'),
    E030: t('Numero riservato a uso interno (circolazione ristretta): non identifica un prodotto nel mercato aperto.'),
    E037: t('Numero riservato ai coupon: non identifica un prodotto.'),
    E039: t('Il numero non risulta assegnato da GS1 a nessuna azienda.'),
  })[code]

/** Segna un testo da tradurre senza tradurlo subito. */
const k = (s: string) => s

const linkLabels: Record<string, string> = {
  pip: k('Informazioni prodotto'),
  hasRetailers: k('Dove acquistare'),
  recipeInfo: k('Ricette'),
  productSustainabilityInfo: k('Sostenibilità'),
  whatsInTheBox: k('Contenuto della confezione'),
  epil: k('Foglietto illustrativo'),
  smpc: k('Riassunto caratteristiche prodotto'),
  instructions: k('Istruzioni'),
  allergenInfo: k('Allergeni'),
  nutritionalInfo: k('Valori nutrizionali'),
  promotion: k('Promozioni'),
  support: k('Assistenza'),
  review: k('Recensioni'),
  certificationInfo: k('Certificazioni'),
  safetyInfo: k('Sicurezza'),
  traceability: k('Tracciabilità'),
  defaultLink: k('Sito del prodotto'),
  relatedVideo: k('Video'),
  socialMedia: k('Social'),
  recallStatus: k('Richiami'),
  registerProduct: k('Registra il prodotto'),
  faqs: k('Domande frequenti'),
  quickStartGuide: k('Guida rapida'),
  sustainabilityInfo: k('Sostenibilità'),
}

const units: Record<string, string> = { GRM: 'g', KGM: 'kg', MGM: 'mg', MLT: 'ml', CLT: 'cl', LTR: 'l', H87: 'pz', MTR: 'm', CMT: 'cm', MMT: 'mm', MTK: 'm²', MTQ: 'm³' }

/** Nome del paese nella lingua corrente. */
const countryName = (code: string) => {
  try {
    return new Intl.DisplayNames([locale()], { type: 'region' }).of(code) ?? code
  } catch {
    return code
  }
}
const unit = (code: string) => (code === 'H87' ? t('pz') : units[code] ?? code)

/** Preferisce la lingua dell'interfaccia, poi l'altra (italiano / inglese), poi la prima disponibile. */
const preferred = () => (lang() === 'en' ? [/^en/i, /^it/i] : [/^it/i, /^en/i])
function pick(values?: Lang[]) {
  if (!values?.length) return undefined
  const [first, second] = preferred()
  return (values.find((v) => first?.test(v.language)) ?? values.find((v) => second?.test(v.language)) ?? values[0])?.value
}

function langOf(value: Lang | string | undefined) {
  return typeof value === 'string' ? value : value?.value
}

function formatAddress(address?: RawLicence['address']) {
  if (!address) return undefined
  const street = langOf(address.streetAddress)
  const city = [langOf(address.postalCode as string), langOf(address.addressLocality)].filter(Boolean).join(' ')
  const region = langOf(address.addressRegion)
  const country = typeof address.countryCode === 'string' ? countryName(address.countryCode) : undefined
  return [street, region && city ? `${city} (${region})` : city, country].filter(Boolean).join(', ') || undefined
}

function mapLicensee(licence?: RawLicence): Licensee | undefined {
  if (!licence) return undefined
  return {
    name: licence.licenseeName,
    prefix: licence.licenceKey,
    mo: licence.licensingMO?.moName,
    gln: licence.licenseeGLN,
    // Il sito dichiarato dal titolare: a volte manca https://, e non va mai usato un indirizzo non web.
    website: licence.contactPoint?.map((c) => webUrl(c.website)).find(Boolean),
    address: formatAddress(licence.address),
    status: licence.licenceStatus ?? licence.status,
  }
}

/** Prima la pagina del prodotto e il link predefinito, poi gli altri nell'ordine del titolare. */
const LINK_ORDER = ['pip', 'defaultLink']

/**
 * Un link per tipo, nella lingua più adatta all'utente. Il tipo è la chiave del linkset (es.
 * https://gs1.org/voc/pip): si mostra nella forma breve gs1:pip. Più tipi sullo stesso indirizzo
 * (spesso gs1:pip e gs1:defaultLink) diventano un solo link con tutti i tipi.
 */
function mapLinks(linkset?: RawRecord['linkset']): VbgLink[] {
  const context = linkset?.[0]
  if (!context) return []
  const links: VbgLink[] = []
  const rank = (short: string) => (LINK_ORDER.includes(short) ? LINK_ORDER.indexOf(short) : LINK_ORDER.length)
  const entries = Object.entries(context)
    .map(([type, targets]) => ({ type, targets, short: (type.split('/').pop() ?? type).replace(/^gs1:/, '') }))
    .sort((a, b) => rank(a.short) - rank(b.short))
  for (const { type, targets, short } of entries) {
    const valid = webTargets(targets)
    const [first, second] = preferred()
    const best =
      valid.find((x) => x.hreflang.some((l) => first?.test(l)) || x.context.includes(lang())) ??
      valid.find((x) => x.hreflang.some((l) => second?.test(l))) ??
      valid[0]
    if (!best) continue
    const curie = /gs1\.org\/voc\/|^gs1:/.test(type) ? `gs1:${short}` : short
    const same = links.find((l) => l.href === best.href)
    if (same) {
      same.types.push(curie)
      continue
    }
    const title = best.title || new URL(best.href).hostname.replace(/^www\./, '')
    links.push({
      label: linkLabels[short] ? t(linkLabels[short]) : title,
      title,
      href: best.href,
      types: [curie],
      lang: best.hreflang[0]?.toLowerCase().split('-')[0],
    })
  }
  return links.slice(0, 8)
}

/** Tutte le destinazioni web del linkset, senza doppioni. */
function linkTargets(linkset?: RawRecord['linkset']): string[] {
  return [...new Set(Object.values(linkset?.[0] ?? {}).flatMap((targets) => webTargets(targets).map((x) => x.href)))]
}

const strings = (value: unknown) => (Array.isArray(value) ? value.filter((s): s is string => typeof s === 'string') : [])

/**
 * Destinazioni di un tipo di link, ripulite: i dati arrivano dal titolare tramite un servizio esterno.
 * Solo indirizzi web validi (un href assente, non http(s) o malformato non diventa un link).
 */
function webTargets(targets: unknown) {
  if (!Array.isArray(targets)) return []
  return targets.flatMap((x: Partial<RawLinkTarget> | null) => {
    const href = webUrl(x?.href)
    if (!x || !href) return []
    return [{ href, title: typeof x.title === 'string' ? x.title.trim() : '', hreflang: strings(x.hreflang), context: strings(x.context) }]
  })
}

/** Data dell'ultimo aggiornamento. "AAAA-MM-GG" è un giorno di calendario: letto come UTC, a ovest di Greenwich sarebbe il giorno prima. */
function formatUpdated(value: string | undefined) {
  if (!value) return undefined
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  const date = day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])) : new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : date.toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' })
}

function mapRecord(record: RawRecord): Verification {
  const issue = record.validationErrors?.[0]?.errors?.[0]
  if (record.code === 5 || issue) {
    return { state: 'invalid', links: [], code: issue?.errorCode, message: (issue && errorMessage(issue.errorCode)) ?? issue?.message ?? t('Il codice non è valido.') }
  }

  const licensee = mapLicensee(record.gs1Licence)
  const links = mapLinks(record.linkset)
  const targets = linkTargets(record.linkset)
  const recordStatus = record.gtinRecordStatus ?? record.keyRecordStatus
  const name = pick(record.productDescription) ?? pick(record.glnRecords?.[0]?.organizationName)

  if (!name || record.glnRecords) {
    return { state: 'licensed', recordStatus, gtin: record.gtin, licensee, links, targets, name: record.glnRecords ? name : undefined }
  }

  return {
    state: 'verified',
    complete: record.isComplete,
    recordStatus,
    gtin: record.gtin,
    name,
    brand: pick(record.brandName),
    image: webUrl(pick(record.productImageUrl)),
    netContent: record.netContent?.map((n) => `${Number(n.value).toLocaleString(locale())} ${unit(n.unitCode)}`).join(' · '),
    category: record.gpcCategoryCode,
    countries: record.countryOfSaleCode?.map((c) => (c.alpha2 ? countryName(c.alpha2) : c.numeric)).join(', '),
    updated: formatUpdated(record.dateUpdated),
    licensee,
    links,
    targets,
  }
}

const loadGpc = lazy(() =>
  import('../vendor/gs1/gpc-bricks-it.json').then((m) => m.default as unknown as { segments: string[]; bricks: Record<string, [string, number]> }),
)

/** Nome italiano del brick GPC, dal file pubblicato da GS1 (caricato solo alla prima verifica). */
async function gpcBrick(code: string): Promise<Pick<Verification, 'categoryName' | 'categorySegment'>> {
  try {
    const gpc = await loadGpc()
    const brick = gpc.bricks[code]
    return brick ? { categoryName: brick[0], categorySegment: gpc.segments[brick[1]] } : {}
  } catch {
    return {}
  }
}

const cache = new Map<string, Promise<Verification>>()

/** Verifica la chiave primaria nel registro Verified by GS1. Le risposte valide restano in cache per la sessione. */
export function verifyKey(ai: string, value: string): Promise<Verification> {
  const endpoint = endpoints[ai]
  if (!endpoint) return Promise.resolve({ state: 'error', links: [], message: t('Tipo di codice non verificabile.') })
  const key = endpoint === 'gtin' ? value.padStart(14, '0') : value
  const cacheKey = `${lang()}:${endpoint}:${key}`
  const hit = cache.get(cacheKey)
  if (hit) return hit

  const request = fetch(`${BASE}/${endpoint}/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify([key]),
  })
    .then(async (res): Promise<Verification> => {
      if (res.status === 401 || res.status === 403) return { state: 'error', links: [], message: t('Il servizio di verifica ha rifiutato l’accesso. Controlla il token API.') }
      if (res.status === 429) return { state: 'error', links: [], message: t('Troppe verifiche in poco tempo: riprova tra un minuto.') }
      if (res.status === 400) return { state: 'error', links: [], message: t('Il servizio di verifica non accetta questo codice.') }
      if (!res.ok) return { state: 'error', links: [], message: t('Il servizio di verifica non risponde (errore {status}).', { status: res.status }) }
      const [record] = (await res.json()) as RawRecord[]
      if (!record) return { state: 'error', links: [], message: t('Risposta vuota dal servizio di verifica.') }
      const verification = mapRecord(record)
      if (verification.category) Object.assign(verification, await gpcBrick(verification.category))
      return verification
    })
    .catch((): Verification => ({ state: 'error', links: [], message: navigator.onLine ? t('Impossibile raggiungere il servizio di verifica.') : t('Sei offline: la verifica richiede una connessione.') }))

  cache.set(cacheKey, request)
  // Gli errori di rete non vanno in cache, così "Riprova" ritenta davvero.
  void request.then((v) => v.state === 'error' && cache.delete(cacheKey))
  return request
}
