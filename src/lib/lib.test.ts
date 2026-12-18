import { afterEach, describe, expect, it, vi } from 'vitest'
import { HISTORY_KEY, isStoredScan, readHistory } from './history'
import { lazy } from './lazy'
import { webUrl } from './url'

afterEach(() => vi.unstubAllGlobals())

describe('indirizzi web dai dati di terzi', () => {
  it('accetta http e https e completa i siti scritti senza schema', () => {
    expect(webUrl('https://www.example.com/prodotto')).toBe('https://www.example.com/prodotto')
    expect(webUrl('http://example.com')).toBe('http://example.com/')
    expect(webUrl('  www.example.com ')).toBe('https://www.example.com/')
    expect(webUrl('example.com:8080/a')).toBe('https://example.com:8080/a')
  })
  it('rifiuta tutto ciò che non è un sito web', () => {
    for (const value of ['javascript:alert(1)', 'JavaScript:alert(1)', 'data:text/html,x', 'mailto:info@example.com', 'ftp://example.com', '', '   ', 'due parole', 'localhost', 'https://localhost/x', 42, undefined, null]) {
      expect(webUrl(value), String(value)).toBeUndefined()
    }
  })
})

describe('caricamento pigro', () => {
  it('riprova dopo un errore e poi riusa il risultato', async () => {
    const load = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error('offline')).mockResolvedValue('ok')
    const get = lazy(load)
    await expect(get()).rejects.toThrow('offline')
    await expect(get()).resolves.toBe('ok')
    await expect(get()).resolves.toBe('ok')
    expect(load).toHaveBeenCalledTimes(2)
  })
})

describe('cronologia salvata', () => {
  const valid = { id: 'a1', raw: '09506000134352', format: 'EAN-13', at: 1, kind: 'gs1', fields: [], primary: { ai: '01', label: 'GTIN', value: '09506000134352', display: '09506000134352' } }

  it('riconosce le voci con la forma di una scansione', () => {
    expect(isStoredScan(valid)).toBe(true)
    expect(isStoredScan({ ...valid, vbg: { state: 'verified', links: [] } })).toBe(true)
  })
  it('scarta voci rovinate o di altro tipo', () => {
    for (const broken of [null, 'testo', [], { ...valid, id: 1 }, { ...valid, kind: 'altro' }, { ...valid, fields: [{ ai: '10' }] }, { ...valid, primary: { ai: '01' } }, { ...valid, vbg: { state: 'verified' } }]) {
      expect(isStoredScan(broken), JSON.stringify(broken)).toBe(false)
    }
  })
  it('legge solo le voci valide e regge un archivio illeggibile', () => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (key: string) => store.get(key) ?? null })
    store.set(HISTORY_KEY, JSON.stringify([valid, { id: 'rotta' }, 7]))
    expect(readHistory().map((s) => s.id)).toEqual(['a1'])
    store.set(HISTORY_KEY, '{non è JSON')
    expect(readHistory()).toEqual([])
    store.set(HISTORY_KEY, '{"id":"oggetto, non elenco"}')
    expect(readHistory()).toEqual([])
  })
})
