import { beforeEach, describe, expect, it } from 'vitest'
import { _setLangForTest } from '../i18n'
import { assessLink, registrableDomain } from './linkSafety'
import type { Verification } from './vbg'
import type { WebRiskResult } from './webRisk'

/** Verifica VbG di fantasia: un titolare con i suoi link. */
const owner = (links: string[], website?: string, targets?: string[]): Verification => ({
  state: 'verified',
  licensee: { name: 'Esempio Srl', website },
  links: links.map((href) => ({ label: 'Link', title: 'Link', href, types: ['gs1:pip'] })),
  targets,
})
const clean: WebRiskResult = { checked: true, threats: [] }

beforeEach(() => _setLangForTest('it'))

describe('dominio registrabile', () => {
  it('tiene separati i siti sui servizi di hosting condivisi', () => {
    expect(registrableDomain('shop.marchioesempio.it')).toBe('marchioesempio.it')
    expect(registrableDomain('www.marchioesempio.co.uk')).toBe('marchioesempio.co.uk')
    expect(registrableDomain('marchioesempio.myshopify.com')).toBe('marchioesempio.myshopify.com')
  })
})

describe('valutazione dei link nei QR Code', () => {
  it('considera del titolare tutti i suoi domini, anche quelli con nomi simili tra loro', () => {
    const vbg = owner(['https://www.marchioesempio.it/prodotto'], 'https://www.marchioesempio.com')
    expect(assessLink('https://www.marchioesempio.com/01/09506000134352', vbg, clean).level).toBe('trusted')
    expect(assessLink('https://www.marchioesempio.it/01/09506000134352', vbg, clean).level).toBe('trusted')
  })
  it('segnala un dominio che imita quello del titolare', () => {
    const check = assessLink('https://www.marchi0esempio.it/01/09506000134352', owner(['https://www.marchioesempio.it/p']), clean)
    expect([check.level, check.imitates]).toEqual(['danger', 'marchioesempio.it'])
  })
  it('usa tutti i link registrati, non solo quelli mostrati nella lingua dell\'utente', () => {
    const vbg = owner(['https://www.marchioesempio.it/p'], undefined, ['https://www.marchioesempio.it/p', 'https://www.marchioesempio.de/p'])
    expect(assessLink('https://www.marchioesempio.de/p', vbg, clean).level).toBe('trusted')
  })
  it('su un hosting condiviso non si fida degli altri sottodomini', () => {
    const vbg = owner(['https://marchioesempio.myshopify.com/p'])
    expect(assessLink('https://marchioesempio.myshopify.com/x', vbg, clean).level).toBe('trusted')
    expect(assessLink('https://altronegozio.myshopify.com/01/09506000134352', vbg, clean).level).toBe('unknown')
  })
  it('su una piattaforma condivisa conta la pagina del titolare, non il dominio', () => {
    const vbg = owner(['https://sites.google.com/view/marchioesempio'])
    expect(assessLink('https://sites.google.com/view/marchioesempio/prodotti', vbg, clean).level).toBe('trusted')
    expect(assessLink('https://docs.google.com/forms/d/abc', vbg, clean).level).toBe('unknown')
    expect(assessLink('https://sites.google.com/view/marchioesempio-falso', vbg, clean).level).toBe('unknown')
  })
  it('resta in attesa finché mancano le verifiche', () => {
    expect(assessLink('https://www.marchioesempio.it/p', undefined, clean).level).toBe('pending')
    expect(assessLink('https://www.marchioesempio.it/p', owner([]), undefined).level).toBe('pending')
  })
})
