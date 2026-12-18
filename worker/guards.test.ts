import { describe, expect, it } from 'vitest'
import { MAX_BODY, isJson, limitKey, originAllowed, readBody, vbgBody } from './guards'

describe('provenienza e formato', () => {
  it('ammette l’app pubblicata e i client senza browser, non gli altri siti', () => {
    expect(originAllowed('https://marcoruberto-gs1it.github.io')).toBe(true)
    expect(originAllowed(null)).toBe(true)
    expect(originAllowed('https://example.com')).toBe(false)
    expect(originAllowed('https://marcoruberto-gs1it.github.io.example.com')).toBe(false)
  })
  it('accetta solo JSON', () => {
    expect(isJson('application/json')).toBe(true)
    expect(isJson('application/json; charset=utf-8')).toBe(true)
    expect(isJson('text/plain')).toBe(false)
    expect(isJson('application/jsonp')).toBe(false)
    expect(isJson(null)).toBe(false)
  })
})

describe('chiave del limite di richieste', () => {
  it('usa l’indirizzo IPv4 e il prefisso /64 per IPv6, anche in forma compressa', () => {
    expect(limitKey('203.0.113.7')).toBe('203.0.113.7')
    expect(limitKey('2001:db8:aa:1:1234:5678:9abc:def0')).toBe('2001:db8:aa:1::/64')
    expect(limitKey('2001:DB8:AA:1::5')).toBe('2001:db8:aa:1::/64')
    expect(limitKey('2001:db8::1')).toBe('2001:db8:0:0::/64')
    expect(limitKey('::1')).toBe('0:0:0:0::/64')
    expect(limitKey(null)).toBe('anonimo')
  })
})

describe('corpo della richiesta', () => {
  const post = (body: string, headers: Record<string, string> = {}) => new Request('https://example.com', { method: 'POST', body, headers })
  it('legge i corpi entro il limite e rifiuta quelli più grandi, anche senza Content-Length affidabile', async () => {
    expect(await readBody(post('{"a":1}'))).toBe('{"a":1}')
    expect(await readBody(post('x'.repeat(MAX_BODY + 1)))).toBeNull()
    expect(await readBody(post('x', { 'Content-Length': String(MAX_BODY + 1) }))).toBeNull()
  })
})

describe('codice da verificare', () => {
  it('accetta un solo codice con i caratteri GS1 e lo riscrive in forma canonica', () => {
    expect(vbgBody('["08001234567897"]')).toBe('["08001234567897"]')
    expect(vbgBody('[ "08001234567897" ]')).toBe('["08001234567897"]')
    // GIAI e GRAI con caratteri dell'insieme 82, CPID con "#".
    expect(vbgBody('["0614141A_B!&*+"]')).toBe('["0614141A_B!&*+"]')
    expect(vbgBody('["9506000A#1-B"]')).toBe('["9506000A#1-B"]')
  })
  it('rifiuta interrogazioni massive, tipi sbagliati e caratteri fuori dagli standard', () => {
    expect(vbgBody('["08001234567897","08001234567898"]')).toBeNull()
    expect(vbgBody('[]')).toBeNull()
    expect(vbgBody('[8001234567897]')).toBeNull()
    expect(vbgBody('"08001234567897"')).toBeNull()
    expect(vbgBody('["0800 1234"]')).toBeNull()
    expect(vbgBody('["abc\\u00e8"]')).toBeNull()
    expect(vbgBody(`["${'1'.repeat(91)}"]`)).toBeNull()
    expect(vbgBody('non json')).toBeNull()
  })
})
