import { describe, expect, it } from 'vitest'
import { stripLinkType, testResolver, walkUpUrl, type Check, type Outcome, type Probe, type ProbeRequest, type Reply } from './resolver'
import { descriptionFileErrors, linksetErrors } from './schemas'

// Dati di esempio: GTIN GS1 di prova (prefisso 950) e domini example.com.
const HOST = 'https://resolver.example.com'
const GTIN = '09506000164908'
const DL = `${HOST}/01/${GTIN}`
const HOME = 'https://brand.example.com/'
const PIP = 'https://brand.example.com/pip'
const CERT_EN = 'https://brand.example.com/en/cert'
const CERT_FR = 'https://brand.example.com/fr/cert'

const LINKSET = {
  linkset: [
    {
      anchor: DL,
      description: 'Maglietta bianca girocollo',
      'https://gs1.org/voc/defaultLink': [{ href: HOME, title: 'Home' }],
      'https://ref.gs1.org/voc/pip': [{ href: PIP, title: 'Scheda prodotto', type: 'text/html', hreflang: ['it'] }],
      'https://gs1.org/voc/certificationInfo': [
        { href: CERT_EN, title: 'Certificate', type: 'text/html', hreflang: ['en'] },
        { href: CERT_FR, title: 'Certificat', type: 'text/html', hreflang: ['fr'] },
      ],
      'https://gs1.org/voc/recipeInfo': [
        { href: 'https://brand.example.com/r1', title: 'Ricetta 1' },
        { href: 'https://brand.example.com/r2', title: 'Ricetta 2' },
      ],
    },
  ],
}

const reply = (status: number, headers: Record<string, string> = {}, body?: string): Reply => ({ status, headers, body })
const redirect = (location: string) => reply(307, { location })

/** Resolver conforme: risponde come chiede lo standard GS1-Conformant resolver. */
function conformant(log: ProbeRequest[] = []): Probe {
  return async (request) => {
    log.push(request)
    const { url, method, headers = {} } = request
    const u = new URL(url)
    const linkType = u.searchParams.get('linkType')
    if (u.pathname === '/.well-known/gs1resolver') return reply(200, { 'access-control-allow-origin': '*' }, JSON.stringify({ resolverRoot: HOST, supportedPrimaryKeys: ['01'] }))
    if (method === 'OPTIONS') return reply(204, { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, HEAD, OPTIONS' })
    if (u.pathname.endsWith('/foo')) return reply(400)
    if (!u.pathname.startsWith(`/01/${GTIN}`)) return reply(404)
    if (linkType === 'linkset' || linkType === 'all' || headers.Accept === 'application/linkset+json') {
      return reply(200, { 'content-type': 'application/linkset+json', link: `<${HOST}/context.jsonld>; rel="http://www.w3.org/ns/json-ld#context"; type="application/ld+json"` }, method === 'GET' ? JSON.stringify(LINKSET) : undefined)
    }
    if (linkType === 'gs1:pip') return redirect(PIP)
    if (linkType === 'gs1:certificationInfo') return redirect(headers['Accept-Language'] === 'fr' ? CERT_FR : CERT_EN)
    if (linkType === 'gs1:recipeInfo') return reply(300)
    if (linkType) return reply(404)
    return redirect(`${HOME}${u.search}`)
  }
}

const options = { origin: 'https://example.org', maxLinkTests: 26, linkTypes: async () => new Set(['defaultLink', 'pip', 'certificationInfo', 'recipeInfo']) }
const status = (outcomes: Outcome[], check: Check) => outcomes.filter((o) => o.check === check).map((o) => o.status)

describe('verifica del resolver (GS1 Resolver Test Suite)', () => {
  it('un resolver conforme supera tutti i controlli', async () => {
    const log: ProbeRequest[] = []
    const outcomes = await testResolver(DL, conformant(log), options)
    const failed = outcomes.filter((o) => o.status !== 'pass' && o.check !== 'httpVersion')
    expect(failed).toEqual([])
    expect(status(outcomes, 'httpVersion')).toEqual(['warn'])
    // linkType=all si prova solo se linkType=linkset non funziona.
    expect(status(outcomes, 'ltAllNoRedirect')).toEqual([])
    expect(status(outcomes, 'loFor')).toEqual(['pass'])
    expect(status(outcomes, 'loVariant')).toEqual(['pass', 'pass'])
    expect(status(outcomes, 'loMultipleChoice')).toEqual(['pass'])
    // Ogni richiesta porta l'Origin; il linkset si chiede con Accept application/linkset+json, senza parametri.
    expect(log.every((r) => r.headers?.Origin === 'https://example.org')).toBe(true)
    expect(log.find((r) => r.method === 'GET' && r.headers?.Accept === 'application/linkset+json')?.url).toBe(DL)
    // Varianti: lingua nell'Accept-Language, tipo nell'Accept, linkType codificato come nella suite.
    const fr = log.find((r) => r.headers?.['Accept-Language'] === 'fr')
    expect(fr).toMatchObject({ url: `${DL}?linkType=gs1%3AcertificationInfo`, headers: { Accept: 'text/html' } })
    // Link senza tipo: nessuna intestazione Accept (la suite inviava "Accept: undefined").
    expect(log.find((r) => r.url.includes('recipeInfo'))?.headers?.Accept).toBeUndefined()
  })

  it('un resolver che non conosce lo standard non supera i controlli critici', async () => {
    const plain: Probe = async ({ url, method }) => (method === 'HEAD' && url === DL ? reply(200) : reply(404, { 'content-type': 'text/html' }, method === 'GET' ? '<html></html>' : undefined))
    const outcomes = await testResolver(DL, plain, options)
    for (const check of ['rdFile', 'validLinkset', 'corsCheck', 'methodsCheck', 'reportWith400', 'ltLinksetNoRedirect', 'ltAllNoRedirect', 'ltAcceptHeader', 'basicWalkUp'] as Check[]) {
      expect(status(outcomes, check), check).toEqual(['fail'])
    }
    expect(status(outcomes, 'tlsOK')).toEqual(['pass'])
    expect(status(outcomes, 'specificLinkTypeNotFound')).toEqual(['pass'])
    expect(outcomes.find((o) => o.check === 'qsPassedOn')).toMatchObject({ status: 'warn', info: { redirected: 0 } })
    // Senza linkset valido non ci sono i controlli sui singoli link.
    expect(status(outcomes, 'defaultLinkExists')).toEqual([])
  })

  it('senza risposta dal server: TLS non superato, nessun esito inventato', async () => {
    const outcomes = await testResolver(DL, async () => ({ error: 'timeout' }), options)
    expect(status(outcomes, 'tlsOK')).toEqual(['fail'])
    expect(status(outcomes, 'legacyLinkHeaders')).toEqual(['skip'])
    expect(outcomes.find((o) => o.check === 'rdFile')?.info).toMatchObject({ error: 'timeout' })
  })

  it('file di descrizione valido ma senza CORS: non leggibile dalle app web, come nella suite', async () => {
    const base = conformant()
    const probe: Probe = async (request) => {
      const r = await base(request)
      return 'error' in r || !request.url.endsWith('/gs1resolver') ? r : { ...r, headers: {} }
    }
    const outcomes = await testResolver(DL, probe, options)
    expect(outcomes.find((o) => o.check === 'rdFile')).toMatchObject({ status: 'fail', info: { code: 200, cors: 0 } })
  })

  it('segue il reindirizzamento a un link meno dettagliato per trovare il linkset', async () => {
    const lot = `${DL}/10/ABC123`
    const log: ProbeRequest[] = []
    const base = conformant(log)
    const probe: Probe = async (request) => {
      const u = new URL(request.url)
      // Dal lotto al GTIN, mantenendo la query.
      if (u.pathname.includes('/10/') && (u.searchParams.has('linkType') || request.method === 'GET')) {
        log.push(request)
        return redirect(`${DL}${u.search}`)
      }
      return base(request)
    }
    const outcomes = await testResolver(lot, probe, options)
    expect(status(outcomes, 'ltLinksetNoRedirect')).toEqual(['pass'])
    expect(status(outcomes, 'ltAcceptHeader')).toEqual(['pass'])
    expect(status(outcomes, 'validLinkset')).toEqual(['pass'])
    expect(log.find((r) => r.method === 'GET' && r.headers?.Accept === 'application/linkset+json' && !r.url.includes('/10/'))?.url).toBe(DL)
    // I link del GTIN valgono anche per il lotto.
    expect(status(outcomes, 'defaultLinkExists')).toEqual(['pass'])
  })

  it('oltre il limite di richieste i controlli dei link risultano non eseguiti', async () => {
    const outcomes = await testResolver(DL, conformant(), { ...options, maxLinkTests: 2 })
    const links = outcomes.filter((o) => ['defaultTarget', 'loFor', 'loVariant', 'loMultipleChoice'].includes(o.check))
    expect(links.map((o) => o.status)).toEqual(['pass', 'pass', 'skip', 'skip', 'skip'])
    expect(links[2]?.info).toMatchObject({ error: 'limit', linkType: 'gs1:certificationInfo' })
  })

  it('segnala i tipi di link GS1 non ratificati e il link predefinito mancante', async () => {
    const odd = { linkset: [{ anchor: DL, 'https://gs1.org/voc/madeUpType': [{ href: PIP, title: 'X' }] }] }
    const base = conformant()
    const probe: Probe = async (request) => {
      const r = await base(request)
      if ('error' in r || request.method !== 'GET' || !r.body?.startsWith('{"linkset"')) return r
      return { ...r, body: JSON.stringify(odd) }
    }
    const outcomes = await testResolver(DL, probe, options)
    expect(outcomes.find((o) => o.check === 'linkTypesDefined')).toMatchObject({ status: 'warn', info: { unknown: 'gs1:madeUpType' } })
    expect(status(outcomes, 'defaultLinkExists')).toEqual(['fail'])
  })

  it('costruisce il link con un qualificatore inventato e confronta i link senza linkType', () => {
    expect(walkUpUrl(`${DL}/21/XYZ?x=1`)).toBe(`${DL}/10/KL8G`)
    expect(walkUpUrl(`${HOST}/414/9506000164905/254/A`)).toBe(`${HOST}/414/9506000164905/254/KL8G`)
    expect(walkUpUrl(`${HOST}/00/095060001343999999`)).toBeNull()
    expect(stripLinkType(`${PIP}?linkType=gs1:pip`, 'gs1:pip')).toBe(PIP)
    expect(stripLinkType(`${PIP}?a=1&linkType=gs1%3Apip`, 'gs1:pip')).toBe(`${PIP}?a=1`)
    expect(stripLinkType(undefined, 'gs1:pip')).toBeUndefined()
  })
})

describe('schemi JSON della test suite', () => {
  it('linkset: valido secondo lo schema GS1', () => {
    expect(linksetErrors(LINKSET)).toEqual([])
    expect(linksetErrors({ linkset: [{ anchor: DL, describedby: [{ href: PIP, title: 'Descrizione' }] }] })).toEqual([])
  })

  it('linkset: chiavi CURIE, proprietà mancanti o in più, lingue e tipi non validi', () => {
    expect(linksetErrors({ linkset: [{ anchor: DL, 'gs1:pip': [{ href: PIP, title: 'X' }] }] })).toEqual(['/linkset/0 must NOT have additional properties (gs1:pip)'])
    expect(linksetErrors({ linkset: [{ anchor: DL, 'https://gs1.org/voc/pip': [{ href: PIP }] }] })).toEqual(["/linkset/0/https:~1~1gs1.org~1voc~1pip/0 must have required property 'title'"])
    expect(linksetErrors({ linkset: [{ anchor: DL, 'https://gs1.org/voc/pip': [{ href: PIP, title: 'X', hreflang: ['ita'], lang: 'it' }] }] })).toHaveLength(2)
    expect(linksetErrors({ linkset: {} })).toEqual(['/linkset must be array'])
    expect(linksetErrors({ linkset: [], '@context': 'x' })).toEqual(['/ must NOT have additional properties (@context)'])
    expect(linksetErrors([])).toEqual(['/ must be object'])
  })

  it('file di descrizione: proprietà obbligatorie e chiavi ammesse', () => {
    expect(descriptionFileErrors({ resolverRoot: HOST, supportedPrimaryKeys: ['all'], name: 'Resolver di prova', supportedLinkType: [{ namespace: 'https://gs1.org/voc/', prefix: 'gs1:' }] })).toEqual([])
    expect(descriptionFileErrors({ resolverRoot: HOST })).toEqual(["/ must have required property 'supportedPrimaryKeys'"])
    expect(descriptionFileErrors({ resolverRoot: HOST, supportedPrimaryKeys: ['01', 'gtin'] })).toEqual(['/supportedPrimaryKeys/1 must be equal to one of the allowed values'])
    expect(descriptionFileErrors({ resolverRoot: HOST, supportedPrimaryKeys: [], supportedLinkType: [{ prefix: 'gs1' }] })).toHaveLength(1)
  })
})
