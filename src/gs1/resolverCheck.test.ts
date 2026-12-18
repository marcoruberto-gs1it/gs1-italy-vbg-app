import { describe, expect, it } from 'vitest'
import { loadToolkit } from './interpret'
import { addressChecks, parseReply, suiteLink, verdict, type Outcome, type ResolverReport } from './resolverCheck'

// GTIN GS1 di prova (prefisso 950) e domini example.com.
const statuses = (outcomes: Outcome[]) => Object.fromEntries(outcomes.map((o) => [o.check, o.status]))

describe('controlli sull’indirizzo (come la GS1 Resolver Test Suite)', () => {
  it('un GS1 Digital Link https valido supera tutto e va al Worker così com’è', async () => {
    const result = addressChecks(' https://id.gs1.org/01/09506000134352 ', await loadToolkit())
    expect(statuses(result.outcomes)).toEqual({ isURL: 'pass', isHttps: 'pass', plausibleDL: 'pass', validDL: 'pass' })
    expect(result.target).toBe('https://id.gs1.org/01/09506000134352')
  })

  it('avvisi: abbreviazioni deprecate, GTIN senza 14 cifre, link http (verificato in https)', async () => {
    const tk = await loadToolkit()
    expect(statuses(addressChecks('https://resolver.example.com/gtin/09506000134352', tk).outcomes)).toMatchObject({ plausibleDL: 'warn', validDL: 'pass' })
    const short = addressChecks('https://resolver.example.com/01/9506000134352', tk)
    expect(short.outcomes.find((o) => o.check === 'validDL')).toMatchObject({ status: 'warn', info: { gtin: '09506000134352' } })
    const http = addressChecks('http://resolver.example.com/01/09506000134352/10/ABC', tk)
    expect(statuses(http.outcomes)).toMatchObject({ isHttps: 'warn', validDL: 'pass' })
    expect(http.target).toBe('https://resolver.example.com/01/09506000134352/10/ABC')
  })

  it('non interroga il resolver se il link non è un GS1 Digital Link valido', async () => {
    const tk = await loadToolkit()
    const wrongDigit = addressChecks('https://resolver.example.com/01/09506000134353', tk)
    expect(statuses(wrongDigit.outcomes)).toMatchObject({ plausibleDL: 'pass', validDL: 'fail' })
    expect(wrongDigit.outcomes.find((o) => o.check === 'validDL')?.info.reason).toMatch(/CHECK DIGIT/)
    expect(wrongDigit.target).toBeUndefined()
    expect(statuses(addressChecks('https://resolver.example.com/prodotti/123', tk).outcomes)).toMatchObject({ isURL: 'pass', plausibleDL: 'fail', validDL: 'fail' })
    expect(statuses(addressChecks('09506000134352', tk).outcomes)).toMatchObject({ isURL: 'fail', plausibleDL: 'fail', validDL: 'fail' })
  })
})

describe('risposta del Worker ed esito', () => {
  it('scarta le voci non valide e i valori che non sono testo o numeri', () => {
    expect(parseReply(null)).toBeNull()
    expect(parseReply({ url: 'x' })).toBeNull()
    const reply = parseReply({
      url: 'https://id.gs1.org/01/09506000134352',
      results: [{ check: 'rdFile', status: 'pass', info: { code: 200, nested: { a: 1 }, nan: Number.NaN } }, { check: 'x', status: 'maybe' }, 'testo', { status: 'pass' }],
    })
    expect(reply?.results).toEqual([{ check: 'rdFile', status: 'pass', info: { code: 200 } }])
  })

  const report = (outcomes: [string, Outcome['status']][]): ResolverReport => ({
    input: 'https://id.gs1.org/01/09506000134352',
    tested: 'https://id.gs1.org/01/09506000134352',
    outcomes: outcomes.map(([check, status]) => ({ check, status, info: {} })),
  })

  it('soglie della suite: conforme al 100%, oltre il 60% quasi, critici prima di tutto', () => {
    expect(verdict(report([['rdFile', 'pass'], ['validLinkset', 'pass'], ['httpVersion', 'warn']]))).toMatchObject({ level: 'pass', percent: 100, warn: 1 })
    expect(verdict(report([['rdFile', 'pass'], ['validLinkset', 'pass'], ['corsCheck', 'pass'], ['x', 'fail']])).level).toBe('mostly')
    expect(verdict(report([['rdFile', 'pass'], ['validLinkset', 'pass'], ['corsCheck', 'pass'], ['x', 'fail'], ['y', 'fail']])).level).toBe('partial')
    expect(verdict(report([['rdFile', 'fail'], ['validLinkset', 'pass']]))).toMatchObject({ level: 'fail', critical: ['rdFile'] })
    expect(verdict(report([['isURL', 'pass'], ['validDL', 'fail']])).level).toBe('invalid')
  })

  it('apre lo stesso link nella test suite ufficiale', () => {
    expect(suiteLink('https://id.gs1.org/01/09506000134352?17=261231')).toBe(
      'https://ref.gs1.org/test-suites/resolver/?https%3A%2F%2Fid.gs1.org%2F01%2F09506000134352%3F17%3D261231',
    )
  })
})
