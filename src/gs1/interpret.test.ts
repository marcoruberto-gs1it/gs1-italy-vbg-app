import { beforeEach, describe, expect, it } from 'vitest'
import { _setLangForTest } from '../i18n'
import { withDisplayFormat, type Scan } from '../components/scan'
import { readable } from './aiFormat'
import { companyKey, expandPrefixes, interpretScan } from './interpret'
import { canCoexist, checkSyntax, translate } from './syntax'

// Numeri degli esempi GS1 (GTIN 09506000134352, prefisso 950 di GS1 Global Office) e numeri di fantasia.
const GTIN = '09506000134352'
const values = (scan: Scan) => Object.fromEntries([...(scan.primary ? [scan.primary] : []), ...scan.fields].map((f) => [f.ai, f.value]))

beforeEach(() => _setLangForTest('it'))

describe('GS1 Digital Link', () => {
  it('legge gli AI che il Toolkit non conosce', async () => {
    const scan = await interpretScan(`https://id.gs1.org/01/${GTIN}?7011=251231&4321=1`, 'QR Code')
    expect(scan.kind).toBe('gs1')
    expect(values(scan)).toMatchObject({ '01': GTIN, '7011': '251231', '4321': '1' })
  })
  it('legge un link con la cifra di controllo errata e lo segnala', async () => {
    const scan = await interpretScan('https://id.gs1.org/01/09506000134353', 'QR Code')
    expect([scan.kind, scan.primary?.value, scan.checkDigit]).toEqual(['gs1', '09506000134353', false])
    expect((await checkSyntax(scan))?.ok).toBe(false)
  })
  it('riconosce la chiave 415 con il qualificatore 8020', async () => {
    const scan = await interpretScan('https://id.gs1.org/415/9506000000008/8020/123', 'QR Code')
    expect([scan.kind, scan.primary?.ai]).toEqual(['gs1', '415'])
  })
  it('accetta le parentesi codificate nei valori', async () => {
    const scan = await interpretScan(`https://id.gs1.org/01/${GTIN}/10/A%281`, 'QR Code')
    expect(values(scan)['10']).toBe('A(1')
    expect((await checkSyntax(scan))?.ok).toBe(true)
  })
  it('un AI obbligatorio mancante resta un avviso, anche nel controllo del link', async () => {
    const check = await checkSyntax(await interpretScan(`https://id.gs1.org/01/${GTIN}?3922=000299`, 'QR Code'))
    expect(check?.ok).toBe(true)
    expect(check?.notices?.map((n) => [n.kind, n.ai])).toContainEqual(['missing', '3922'])
  })
})

describe('parentesi nei valori letti dallo scanner', () => {
  it('un lotto con "(" resta un solo valore', async () => {
    const scan = await interpretScan(`(01)${GTIN}(10)X\\(21)123`, 'GS1 DataMatrix')
    expect(values(scan)).toEqual({ '01': GTIN, '10': 'X(21)123' })
    expect((await checkSyntax(scan))?.ok).toBe(true)
  })
})

describe('organizzazione GS1 che ha assegnato il prefisso', () => {
  it('salta le cifre che precedono il GS1 Company Prefix', () => {
    expect(companyKey('01', GTIN)).toBe('9506000134352')
    expect(companyKey('00', '095060001343520001')).toBe('95060001343520001')
    expect(companyKey('8003', '095060001343520ABC')).toBe('95060001343520ABC')
    expect(companyKey('8006', '095060001343520102')).toBe('9506000134352')
    expect(companyKey('01', '00000080012344')).toBe('80012344')
    expect(companyKey('01', '00000001234565')).toBeNull()
  })
  it('espande gli intervalli del file dei prefissi', () => {
    expect(expandPrefixes([{ prefix: '001 – 003', mo: 'GS1 US' }, { prefix: ['450 - 451 GS1 Japan'], mo: 'To be edited' }, { prefix: '800', mo: 'GS1 Italy' }, { prefix: 5, mo: 'x' }])).toEqual([
      { prefix: '001', mo: 'GS1 US' },
      { prefix: '002', mo: 'GS1 US' },
      { prefix: '003', mo: 'GS1 US' },
      { prefix: '450', mo: 'GS1 Japan' },
      { prefix: '451', mo: 'GS1 Japan' },
      { prefix: '800', mo: 'GS1 Italy' },
    ])
  })
  it('trova l\'organizzazione per GTIN-12, GTIN-8, GRAI e prefissi a intervalli', async () => {
    expect((await interpretScan('012345000065', 'UPC-A')).issuer).toBe('GS1 US')
    expect((await interpretScan('4512345678906', 'EAN-13')).issuer).toBe('GS1 Japan')
    expect((await interpretScan('80012344', 'EAN-8')).issuer).toBe('GS1 Italy')
    expect((await interpretScan('(8003)095060001343520ABC', 'GS1-128')).issuer).toBe('GS1 Global Office')
    expect((await interpretScan(GTIN, 'EAN-13')).issuer).toBe('GS1 Global Office')
  })
})

describe('date', () => {
  const show = (value: string) => readable('17', value, new Map())
  it('non trasforma una data inesistente in un\'altra data', () => {
    for (const value of ['250229', '251300', '230231', '250000']) {
      expect(show(value), value).toEqual({ display: value })
    }
  })
  it('mostra le date valide, anche con il giorno 00', () => {
    expect(show('251200').display).toBe('dicembre 2025')
    expect(show('240229').display).toBe('29 febbraio 2024')
  })
})

describe('nome della simbologia', () => {
  it('chiama ITF-14 solo un ITF di 14 cifre', async () => {
    expect(withDisplayFormat(await interpretScan('00012345678905', 'ITF')).format).toBe('ITF-14')
    expect(withDisplayFormat(await interpretScan('012345678905', 'ITF')).format).toBe('ITF')
  })
})

describe('GS1 Barcode Syntax Engine', () => {
  it('riconosce una coppia vietata anche dietro un valore non valido', async () => {
    expect(await canCoexist(`(02)${GTIN}(37)24(17)251340(01)${GTIN}`)).toBe(false)
    expect(await canCoexist(`(01)${GTIN}(17)251340(10)AB`)).toBe(true)
  })
  it('traduce per intero l\'elenco degli AI obbligatori', () => {
    expect(translate('Required AIs for AI (3922) are not satisfied: 30,31nn,32nn')).toBe('L’AI (3922) richiede anche uno di questi AI, che mancano: 30, 31nn, 32nn.')
  })
})
