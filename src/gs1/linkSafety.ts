/*
 * Valutazione dei link letti da un QR Code, contro quishing e phishing.
 *
 * Un GS1 Digital Link può stare su qualsiasi dominio, quindi la correttezza del link non dice nulla
 * sulla sua affidabilità. Il riferimento è il registro Verified by GS1: un dominio è considerato del
 * titolare solo se compare tra i link o il sito web che il titolare ha registrato per quel codice.
 */
import { t } from '../i18n'
import type { Verification } from './vbg'
import { threatLabel, type WebRiskResult } from './webRisk'

export type LinkLevel = 'trusted' | 'unknown' | 'danger' | 'pending'

export type LinkCheck = {
  url: string
  /** Dominio come lo vede il browser (i caratteri internazionali restano in forma xn--). */
  host: string
  level: LinkLevel
  /** Perché il link è affidabile o meno, nella lingua corrente. */
  reasons: string[]
  /** Dominio registrato a cui il link somiglia, se sembra un'imitazione. */
  imitates?: string
}

/** Resolver ufficiali GS1: portano sempre alla destinazione scelta dal titolare del codice. */
const GS1_RESOLVERS = new Set(['id.gs1.org'])

const SHORTENERS = new Set([
  'bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'ow.ly', 'is.gd', 'buff.ly', 'rebrand.ly', 'cutt.ly', 'shorturl.at',
  's.id', 'rb.gy', 't.ly', 'qrco.de', 'tiny.cc', 'bl.ink', 'shor.by', 'v.gd', 'lnkd.in', 'qr.me-qr.com',
])

// Suffissi a due livelli più comuni, per ricavare il dominio registrabile (es. azienda.co.uk).
const SECOND_LEVEL = new Set(['co.uk', 'org.uk', 'ac.uk', 'com.au', 'net.au', 'co.jp', 'co.nz', 'com.br', 'com.cn', 'co.za', 'com.mx', 'com.tr', 'co.in', 'com.ar', 'com.sg', 'co.kr', 'gov.it'])

/**
 * Servizi che danno a chiunque un sottodominio (sezione "private" della Public Suffix List): il sito
 * di un'azienda è marchio.myshopify.com, non tutto myshopify.com.
 */
const HOSTING_SUFFIXES = new Set([
  'myshopify.com', 'github.io', 'netlify.app', 'vercel.app', 'pages.dev', 'workers.dev', 'web.app', 'firebaseapp.com',
  'herokuapp.com', 'azurewebsites.net', 'wixsite.com', 'squarespace.com', 'blogspot.com', 'wordpress.com', 'weebly.com',
  'webflow.io', 'notion.site', 'glitch.me', 'onrender.com', 'fly.dev', 'carrd.co', 'jimdosite.com', 'altervista.org',
  'business.site', 'framer.website', 'godaddysites.com', 'mystrikingly.com', 'company.site', 'square.site', 'ueniweb.com',
])

/**
 * Piattaforme in cui le pagine di tutti stanno sotto lo stesso dominio (facebook.com/marchio,
 * sites.google.com/view/marchio): il dominio non dice di chi è la pagina, serve confrontare l'indirizzo.
 */
const SHARED_PLATFORMS = new Set([
  'google.com', 'facebook.com', 'instagram.com', 'linkedin.com', 'youtube.com', 'tiktok.com', 'x.com', 'twitter.com',
  'pinterest.com', 'linktr.ee', 'medium.com', 'wa.me', 't.me', 'amazon.com', 'amazon.it', 'amazon.de', 'amazon.fr',
  'amazon.es', 'amazon.co.uk', 'ebay.com', 'ebay.it', 'etsy.com', 'dropbox.com', 'canva.site', 'flowcode.com',
])

/** Dominio registrabile: "shop.marchio.com" → "marchio.com"; "marchio.myshopify.com" resta com'è. */
export function registrableDomain(host: string) {
  const labels = host.toLowerCase().replace(/\.$/, '').split('.')
  if (labels.length <= 2) return labels.join('.')
  const lastTwo = labels.slice(-2).join('.')
  return SECOND_LEVEL.has(lastTwo) || HOSTING_SUFFIXES.has(lastTwo) ? labels.slice(-3).join('.') : lastTwo
}

function hostOf(href: string) {
  try {
    return new URL(href).hostname.toLowerCase()
  } catch {
    return undefined
  }
}

function levenshtein(a: string, b: string) {
  // Una sola riga della matrice: row[j] è la distanza tra a[0..i] e b[0..j]. Gli indici restano sempre nei limiti.
  const row = Array.from({ length: b.length + 1 }, (_, i) => i)
  const at = (j: number) => row[j] ?? 0
  for (let i = 1; i <= a.length; i++) {
    let prev = at(0)
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const temp = at(j)
      row[j] = Math.min(at(j) + 1, at(j - 1) + 1, prev + (a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1))
      prev = temp
    }
  }
  return at(b.length)
}

/**
 * Indirizzi che il titolare ha registrato su Verified by GS1: tutti i link del linkset (ogni tipo e
 * lingua, non solo quelli mostrati) e il sito web della licenza. Le verifiche salvate prima di
 * `targets` hanno solo i link mostrati.
 */
function registeredHrefs(vbg?: Verification) {
  if (!vbg) return []
  return [...(vbg.targets ?? vbg.links.map((l) => l.href)), ...(vbg.licensee?.website ? [vbg.licensee.website] : [])]
}

/** Domini che il titolare del codice ha registrato su Verified by GS1. */
export function registeredDomains(vbg?: Verification) {
  return [...new Set(registeredHrefs(vbg).map(hostOf).filter((h): h is string => Boolean(h)).map(registrableDomain))]
}

/** Host e percorso senza "www." e senza barra finale: "facebook.com/marchio". */
const pageOf = (url: URL) => `${url.hostname.toLowerCase().replace(/^www\./, '')}${url.pathname.replace(/\/+$/, '')}`

/** Su una piattaforma condivisa: l'indirizzo è una pagina registrata dal titolare o una sua sottopagina. */
function withinRegisteredPage(url: URL, hrefs: string[]) {
  const page = pageOf(url)
  return hrefs.some((href) => {
    try {
      const registered = pageOf(new URL(href))
      // Serve un percorso: "facebook.com" da solo non identifica nessuna pagina.
      return registered.includes('/') && (page === registered || page.startsWith(`${registered}/`))
    } catch {
      return false
    }
  })
}

/**
 * @param vbg verifica VbG del codice contenuto nel link; `undefined` se ancora in corso,
 *            `null` se il link non contiene un codice GS1 (codice con un link qualsiasi).
 * @param webRisk esito del controllo negli elenchi di siti malevoli di Google; `undefined` se in corso.
 */
export function assessLink(url: string, vbg: Verification | undefined | null, webRisk?: WebRiskResult): LinkCheck {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return { url, host: url, level: 'danger', reasons: [t('L’indirizzo non è valido.')] }
  }
  const host = parsed.hostname.toLowerCase()
  const domain = registrableDomain(host)
  const danger: string[] = []
  const warnings: string[] = []

  // Segnali di pericolo: valgono anche per i domini registrati.
  if (webRisk?.threats.length) danger.push(t('Google segnala questo sito come {threats}.', { threats: webRisk.threats.map(threatLabel).join(', ') }))
  if (parsed.username || parsed.password || /^[^/]*\/\/[^/]*@/.test(url)) danger.push(t('L’indirizzo contiene una “@”, un trucco per nascondere il dominio reale.'))
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[')) danger.push(t('Al posto del nome di un sito c’è un indirizzo IP.'))
  if (host.split('.').some((label) => label.startsWith('xn--'))) danger.push(t('Il dominio contiene caratteri speciali che possono imitare il nome di un marchio noto.'))
  if (parsed.protocol !== 'https:') warnings.push(t('La connessione non è cifrata (http invece di https).'))
  if (SHORTENERS.has(host) || SHORTENERS.has(domain)) warnings.push(t('È un link accorciato: la destinazione reale è nascosta.'))

  // Informazione positiva: non cambia il livello, si aggiunge ai motivi.
  const clean = webRisk?.checked && !webRisk.threats.length ? [t('Non risulta negli elenchi di siti malevoli di Google (Web Risk).')] : []

  if (GS1_RESOLVERS.has(host) && !danger.length) {
    return { url, host, level: warnings.length ? 'unknown' : 'trusted', reasons: [t('Resolver ufficiale GS1: porta alla pagina scelta dal titolare del codice.'), ...warnings, ...clean] }
  }

  const hrefs = vbg ? registeredHrefs(vbg) : []
  const registered = vbg ? registeredDomains(vbg) : []
  const shared = SHARED_PLATFORMS.has(domain)
  // Su una piattaforma condivisa conta la pagina, altrove il dominio.
  const owned = shared ? withinRegisteredPage(parsed, hrefs) : registered.includes(domain)

  // Imitazione: un dominio diverso da tutti quelli del titolare ma con un nome quasi uguale. I domini
  // del titolare non si confrontano tra loro (marchio.it e marchio.com sono entrambi suoi).
  const name = domain.split('.')[0] ?? ''
  const imitates = registered.includes(domain)
    ? undefined
    : registered.find((r) => !SHARED_PLATFORMS.has(r) && name.length >= 4 && levenshtein(name, r.split('.')[0] ?? '') <= 2)
  if (imitates) danger.push(t('Il dominio somiglia a {domain}, registrato dal titolare, ma non è lo stesso.', { domain: imitates }))

  if (danger.length) return { url, host, level: 'danger', reasons: [...danger, ...warnings], imitates }
  if (vbg === undefined || webRisk === undefined) return { url, host, level: 'pending', reasons: [t('Controllo il dominio nel registro Verified by GS1 e negli elenchi di siti malevoli…')] }

  if (owned) {
    const owner = vbg?.licensee?.name
    const reason = shared
      ? owner
        ? t('La pagina è tra quelle registrate da {owner} su Verified by GS1.', { owner })
        : t('La pagina è tra quelle registrate dal titolare del codice su Verified by GS1.')
      : owner
        ? t('Il dominio {domain} è registrato da {owner} su Verified by GS1.', { domain, owner })
        : t('Il dominio {domain} è registrato dal titolare del codice su Verified by GS1.', { domain })
    return { url, host, level: warnings.length ? 'unknown' : 'trusted', reasons: [reason, ...warnings, ...clean] }
  }

  const why =
    vbg === null
      ? t('Il codice letto non contiene dati GS1: non c’è un titolare a cui confrontare il dominio.')
      : vbg.state === 'error'
        ? t('Il registro Verified by GS1 non è raggiungibile: il dominio non è stato confrontato.')
        : vbg.state === 'invalid'
          ? t('Il codice contenuto nel link non risulta valido nel registro GS1.')
          : shared
            ? t('{domain} ospita pagine di chiunque: questa non è tra quelle registrate dal titolare su Verified by GS1.', { domain })
            : registered.length
              ? t('Il dominio {domain} non è tra quelli registrati dal titolare su Verified by GS1.', { domain })
              : t('Il titolare non ha registrato siti o link su Verified by GS1: il dominio non è confrontabile.')
  return { url, host, level: 'unknown', reasons: [why, ...warnings, ...clean] }
}
