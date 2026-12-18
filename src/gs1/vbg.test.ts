import { afterEach, describe, expect, it, vi } from 'vitest'
import { _setLangForTest } from '../i18n'
import { verifyKey } from './vbg'

/** Risposta finta dell'API Verified by GS1 (dati di fantasia). */
function respond(record: unknown, status = 200) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify([record]), { status, headers: { 'Content-Type': 'application/json' } }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const VOC = 'https://gs1.org/voc/'
let gtin = 8001234567000
/** Ogni test usa un GTIN diverso: le risposte restano in cache per la sessione. */
const nextGtin = () => String(gtin++)

afterEach(() => {
  vi.unstubAllGlobals()
  _setLangForTest('it')
})

describe('Verified by GS1: link del produttore', () => {
  it('mette prima la pagina del prodotto e unisce i tipi che puntano allo stesso indirizzo', async () => {
    _setLangForTest('it')
    respond({
      gtin: '08001234567897',
      productDescription: [{ language: 'it', value: 'Biscotti' }],
      linkset: [
        {
          anchor: 'https://id.gs1.org/01/08001234567897',
          [`${VOC}nutritionalInfo`]: [{ href: 'https://example.com/valori', title: 'Valori' }],
          [`${VOC}defaultLink`]: [{ href: 'https://example.com/prodotto', title: 'Prodotto' }],
          [`${VOC}pip`]: [{ href: 'https://example.com/prodotto', title: 'Prodotto', hreflang: ['it'] }],
        },
      ],
    })
    const result = await verifyKey('01', nextGtin())
    expect(result.links.map((l) => [l.href, l.types])).toEqual([
      ['https://example.com/prodotto', ['gs1:pip', 'gs1:defaultLink']],
      ['https://example.com/valori', ['gs1:nutritionalInfo']],
    ])
    expect(result.links[0]?.label).toBe('Informazioni prodotto')
  })

  it('sceglie la lingua dell’interfaccia e ricorda quella della pagina', async () => {
    _setLangForTest('en')
    respond({
      productDescription: [{ language: 'en', value: 'Biscuits' }],
      linkset: [
        {
          [`${VOC}pip`]: [
            { href: 'https://example.com/it', title: 'Prodotto', hreflang: ['it'] },
            { href: 'https://example.com/en', title: 'Product', hreflang: ['en-GB'] },
          ],
        },
      ],
    })
    const [link] = (await verifyKey('01', nextGtin())).links
    expect([link?.href, link?.lang]).toEqual(['https://example.com/en', 'en'])
  })

  it('mostra la forma breve per i tipi del vocabolario GS1 e il nome completo per gli altri', async () => {
    respond({
      productDescription: [{ language: 'it', value: 'Biscotti' }],
      linkset: [{ 'gs1:recipeInfo': [{ href: 'https://example.com/ricette', title: 'Ricette' }], 'https://example.com/voc/custom': [{ href: 'https://example.com/x', title: 'Altro' }] }],
    })
    const { links } = await verifyKey('01', nextGtin())
    expect(links.map((l) => l.types[0])).toEqual(['gs1:recipeInfo', 'custom'])
    expect(links[1]?.label).toBe('Altro')
  })

  it('ignora voci del linkset vuote o senza indirizzo', async () => {
    respond({
      productDescription: [{ language: 'it', value: 'Biscotti' }],
      linkset: [{ anchor: 'https://id.gs1.org/01/1', [`${VOC}pip`]: [], [`${VOC}faqs`]: [{ title: 'Senza link' }] }],
    })
    expect((await verifyKey('01', nextGtin())).links).toEqual([])
  })

  it('scarta gli indirizzi che non sono siti web e completa quelli senza https', async () => {
    respond({
      productDescription: [{ language: 'it', value: 'Biscotti' }],
      gs1Licence: { licenseeName: 'Esempio Srl', contactPoint: [{ website: 'javascript:alert(1)' }, { website: 'www.example.com' }] },
      productImageUrl: [{ language: 'it', value: 'data:image/png;base64,AAAA' }],
      linkset: [{ [`${VOC}pip`]: [{ href: 'javascript:alert(1)', title: 'Prodotto' }], [`${VOC}faqs`]: [{ href: 'https://example.com/faq', title: '' }] }],
    })
    const result = await verifyKey('01', nextGtin())
    expect(result.licensee?.website).toBe('https://www.example.com/')
    expect(result.image).toBeUndefined()
    expect(result.links.map((l) => [l.href, l.title])).toEqual([['https://example.com/faq', 'example.com']])
  })

  it('conserva tutti gli indirizzi del titolare, di ogni lingua', async () => {
    respond({
      productDescription: [{ language: 'it', value: 'Biscotti' }],
      linkset: [{ [`${VOC}pip`]: [{ href: 'https://example.it/p', title: 'Prodotto', hreflang: ['it'] }, { href: 'https://example.de/p', title: 'Produkt', hreflang: ['de'] }] }],
    })
    const result = await verifyKey('01', nextGtin())
    expect(result.links.map((l) => l.href)).toEqual(['https://example.it/p'])
    expect(result.targets).toEqual(['https://example.it/p', 'https://example.de/p'])
  })

  it('mostra una data senza ora come giorno di calendario', async () => {
    respond({ productDescription: [{ language: 'it', value: 'Biscotti' }], dateUpdated: '2024-05-01' })
    expect((await verifyKey('01', nextGtin())).updated).toBe('1 maggio 2024')
  })
})

describe('Verified by GS1: risposte del servizio', () => {
  it('distingue il token rifiutato da un errore del servizio', async () => {
    respond({}, 401)
    expect((await verifyKey('01', nextGtin())).state).toBe('error')
    respond({}, 503)
    const result = await verifyKey('01', nextGtin())
    expect([result.state, result.message]).toEqual(['error', 'Il servizio di verifica non risponde (errore 503).'])
  })

  it('riconosce un numero non assegnato', async () => {
    respond({ validationErrors: [{ errors: [{ errorCode: 'E039', message: 'not allocated' }] }] })
    const result = await verifyKey('01', nextGtin())
    expect([result.state, result.code]).toEqual(['invalid', 'E039'])
  })
})
