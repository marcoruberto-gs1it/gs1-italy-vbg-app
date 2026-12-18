import { useEffect, useRef, useState } from 'react'
import gsap from 'gsap'
import { useGSAP } from '@gsap/react'
import { ArrowUpRight, CircleCheck, CircleMinus, CircleX, LoaderCircle, RotateCcw, ServerCog, TriangleAlert } from 'lucide-react'
import { checkResolver, suiteLink, verdict, type Info, type Outcome, type ResolverReport, type Status } from '../gs1/resolverCheck'
import { t } from '../i18n'

/*
 * Verifica del resolver di un GS1 Digital Link: esito complessivo e controlli della GS1 Resolver Test
 * Suite, raggruppati per argomento. I dettagli tecnici (richiesta, risposta, indirizzi) sono a richiesta.
 */

const EXAMPLE = 'https://id.gs1.org/01/09506000134352'

type Group = 'link' | 'server' | 'answers' | 'linkset' | 'redirects'

const GROUP_OF: Record<string, Group> = {
  isURL: 'link', isHttps: 'link', plausibleDL: 'link', validDL: 'link',
  tlsOK: 'server', httpVersion: 'server', rdFile: 'server', corsCheck: 'server', methodsCheck: 'server',
  basicWalkUp: 'answers', reportWith400: 'answers', noErrorWith200: 'answers', trailingSlash: 'answers',
  qsPassedOn: 'answers', legacyLinkHeaders: 'answers', specificLinkTypeNotFound: 'answers',
  ltLinksetNoRedirect: 'linkset', ltAllNoRedirect: 'linkset', ltAcceptHeader: 'linkset', validLinkset: 'linkset',
  declaredContentType: 'linkset', linksetJsonldCheck: 'linkset', defaultLinkExists: 'linkset', singleDefaultLink: 'linkset',
  singleMultiLink: 'linkset', linkTypesDefined: 'linkset',
  defaultTarget: 'redirects', loFor: 'redirects', loVariant: 'redirects', loMultipleChoice: 'redirects',
}

const GROUPS: Group[] = ['link', 'server', 'answers', 'linkset', 'redirects']

function groupTitle(group: Group) {
  switch (group) {
    case 'link': return t('Il link')
    case 'server': return t('Il server')
    case 'answers': return t('Le risposte')
    case 'linkset': return t('Il linkset')
    case 'redirects': return t('I reindirizzamenti')
  }
}

const str = (v: string | number | undefined) => (v === undefined ? '' : String(v))

/** Richiesta non riuscita: lo stesso messaggio per tutti i controlli. */
function failureText(error: string | number | undefined): string | null {
  switch (error) {
    case 'timeout': return t('Il resolver non ha risposto entro 8 secondi.')
    case 'network': return t('Il resolver non è raggiungibile.')
    case 'blocked': return t('Reindirizzamento verso un indirizzo non ammesso: solo https su domini pubblici.')
    case 'limit': return t('Non verificato: raggiunto il limite di richieste per una verifica.')
    default: return null
  }
}

/** Attributi di un link (lingua, formato, contesto), per distinguere i link dello stesso tipo. */
function attributes(info: Info) {
  const parts: string[] = []
  if (info.lang !== undefined) parts.push(t('lingua {lang}', { lang: info.lang }))
  if (info.type !== undefined) parts.push(t('formato {type}', { type: info.type }))
  if (info.context !== undefined) parts.push(t('contesto {context}', { context: info.context }))
  return parts.join(', ')
}

/** Titolo (il requisito) e messaggio (l'esito) di un controllo. */
function describe({ check, status, info }: Outcome): { title: string; message: string } {
  const ok = status === 'pass'
  const failure = status === 'pass' ? null : failureText(info.error)
  const code = str(info.code)
  const linkType = str(info.linkType)
  const pick = (pass: string, other: string) => ({ message: failure ?? (ok ? pass : other) })
  switch (check) {
    case 'isURL':
      return { title: t('Indirizzo web'), ...pick(t('È un indirizzo web valido.'), t('Non è un indirizzo web valido.')) }
    case 'isHttps':
      return { title: t('HTTPS'), ...pick(t('Il link usa HTTPS.'), info.upgraded ? t('Il link usa HTTP: i controlli sul resolver usano l’indirizzo HTTPS.') : t('Il link non usa HTTPS.')) }
    case 'plausibleDL':
      return {
        title: t('Sintassi GS1 Digital Link'),
        ...pick(t('Il link ha la struttura di un GS1 Digital Link.'), status === 'warn'
          ? t('Il link usa abbreviazioni come /gtin/, eliminate dallo standard nel 2022 (versione 1.3.0): al loro posto vanno i numeri degli AI, come /01/.')
          : t('Il link non ha la struttura di un GS1 Digital Link non compresso.')),
      }
    case 'validDL':
      return {
        title: t('GS1 Digital Link valido'),
        ...pick(t('Una sola chiave GS1, con la cifra di controllo corretta.'), status === 'warn'
          ? t('Il GTIN non ha 14 cifre: dalla versione 1.4.0 dello standard (2023) va scritto per intero, cioè {gtin}.', { gtin: str(info.gtin) })
          : t('Non è un GS1 Digital Link valido: il resolver non viene interrogato.')),
      }
    case 'tlsOK':
      return { title: t('Connessione sicura (TLS)'), message: ok ? t('Il resolver risponde su HTTPS.') : t('Il resolver non risponde su HTTPS.') }
    case 'httpVersion':
      return { title: t('HTTP 1.1 o superiore'), message: ok ? t('Il server supporta HTTP 1.1 o superiore.') : t('Versione non rilevabile da qui: se gli altri controlli sono superati, è quasi certamente corretta.') }
    case 'rdFile':
      return { title: t('File di descrizione del resolver'), ...pick(t('Presente in /.well-known/gs1resolver e conforme allo schema GS1.'), descriptionFileProblem(info)) }
    case 'corsCheck':
      return { title: t('Accesso dalle app web (CORS)'), ...pick(t('Il resolver invia le intestazioni CORS.'), t('Intestazioni CORS non trovate: le app web non possono interrogare il resolver.')) }
    case 'methodsCheck':
      return { title: t('Metodi GET, HEAD e OPTIONS'), ...pick(t('Il resolver dichiara tutti e tre i metodi.'), t('Il resolver non dichiara tutti e tre i metodi.')) }
    case 'basicWalkUp':
      return {
        title: t('Qualificatori della chiave'),
        ...pick(t('Con un lotto o un’estensione che non conosce, il resolver risale alla chiave invece di rispondere 404.'), t('Con un lotto o un’estensione che non conosce, il resolver risponde 404 invece di risalire alla chiave.')),
      }
    case 'reportWith400':
      return { title: t('Errori segnalati con 400'), ...pick(t('Un link non valido riceve la risposta 400.'), t('Un link non valido riceve la risposta {code} invece di 400.', { code })) }
    case 'noErrorWith200':
      return { title: t('Nessun errore con 200 OK'), ...pick(t('Gli errori non vengono segnalati con 200 OK.'), t('Un link non valido riceve 200 OK, come se fosse corretto.')) }
    case 'trailingSlash':
      return { title: t('Barra finale'), ...pick(t('Stessa risposta con e senza la barra / alla fine del link.'), t('Risposte diverse con e senza la barra / alla fine del link.')) }
    case 'qsPassedOn':
      return {
        title: t('Parametri nella query'),
        ...pick(t('Quando reindirizza, il resolver mantiene i parametri della query.'), info.redirected === 0
          ? t('Il link non viene reindirizzato: non si può verificare se i parametri della query vengono mantenuti.')
          : t('Quando reindirizza, il resolver non mantiene i parametri della query. Se li toglie di proposito per questo link, prova con un altro.')),
      }
    case 'legacyLinkHeaders':
      return {
        title: t('Intestazione HTTP Link'),
        message: status === 'skip' ? t('Non verificabile: nessuna risposta dal resolver.') : ok ? t('Nessun link superfluo nell’intestazione Link.') : t('L’intestazione Link elenca i link del prodotto: pratica deprecata dalla versione 1.0.0 dello standard sui resolver (2024).'),
      }
    case 'specificLinkTypeNotFound':
      return { title: t('Tipo di link che non esiste'), ...pick(t('Il resolver risponde 404.'), t('Il resolver risponde {code} invece di 404.', { code })) }
    case 'ltLinksetNoRedirect':
      return { title: t('Linkset con linkType=linkset'), ...pick(t('Il resolver restituisce il linkset senza reindirizzare.'), t('Il resolver reindirizza o risponde con un errore.')) }
    case 'ltAllNoRedirect':
      return { title: t('Linkset con linkType=all'), message: failure ?? (status === 'warn' ? t('Funziona, ma linkType=all è deprecato dal 2024 (versione 1.0.0): va usato linkType=linkset.') : t('Il resolver reindirizza o risponde con un errore.')) }
    case 'ltAcceptHeader':
      return { title: t('Linkset con Accept: application/linkset+json'), ...pick(t('Il resolver restituisce il linkset senza reindirizzare.'), t('Il resolver reindirizza o risponde con un errore.')) }
    case 'validLinkset':
      return {
        title: t('Linkset valido'),
        ...pick(t('Il linkset è conforme allo schema GS1 (RFC 9264).'), info.errors !== 'JSON'
          ? t('Il linkset non è conforme allo schema GS1.')
          : code && code !== '200'
            ? t('Il resolver non restituisce il linkset in JSON (risposta HTTP {code}).', { code })
            : t('La risposta non è un JSON valido.')),
      }
    case 'declaredContentType':
      return {
        title: t('Tipo di contenuto del linkset'),
        message: failure ?? (ok ? t('Dichiarato come application/linkset+json.') : status === 'warn' ? t('Dichiarato come application/json invece di application/linkset+json.') : t('Non dichiarato come application/linkset+json.')),
      }
    case 'linksetJsonldCheck':
      return { title: t('Contesto JSON-LD'), ...pick(t('La risposta indica il file di contesto JSON-LD nell’intestazione Link.'), t('La risposta non indica il file di contesto JSON-LD nell’intestazione Link.')) }
    case 'defaultLinkExists':
      return {
        title: t('Link predefinito'),
        message: ok ? t('Il linkset ha il link predefinito (gs1:defaultLink).') : info.anchored === 0 ? t('Nel linkset non c’è un anchor uguale al link verificato: il link predefinito non si trova.') : t('Il linkset non ha il link predefinito (gs1:defaultLink).'),
      }
    case 'singleDefaultLink':
      return { title: t('Un solo link predefinito'), message: ok ? t('C’è un solo link predefinito.') : t('Ci sono {count} link predefiniti: ne serve esattamente uno.', { count: str(info.count) }) }
    case 'singleMultiLink':
      return { title: t('gs1:defaultLinkMulti'), message: t('C’è un solo link gs1:defaultLinkMulti: questo tipo serve a scegliere tra più link, per esempio in base alla lingua.') }
    case 'linkTypesDefined':
      return { title: t('Tipi di link GS1'), message: ok ? t('Tutti i tipi di link gs1: sono nel vocabolario GS1 ratificato.') : t('Non sono nel vocabolario GS1 ratificato: {unknown}.', { unknown: str(info.unknown) }) }
    case 'defaultTarget':
      return { title: t('Reindirizzamento predefinito'), ...pick(t('Senza altre indicazioni il resolver porta al link predefinito.'), t('Senza altre indicazioni il resolver non porta al link predefinito.')) }
    case 'loFor':
      return { title: linkType, ...pick(t('Il resolver porta al link di questo tipo.'), t('Il resolver non porta al link di questo tipo.')) }
    case 'loVariant': {
      const attrs = attributes(info) || t('nessun attributo')
      return {
        title: linkType,
        message: failure ?? (ok
          ? t('Il resolver porta al link giusto ({attrs}).', { attrs })
          : status === 'warn'
            ? t('Il resolver risponde 300 (scelta multipla): il link ({attrs}) non è verificabile.', { attrs })
            : t('Il resolver non porta al link giusto ({attrs}).', { attrs })),
      }
    }
    case 'loMultipleChoice':
      return {
        title: linkType,
        ...pick(t('Più link con gli stessi attributi: il resolver risponde 300 (scelta multipla), come previsto.'), t('Più link con gli stessi attributi: il resolver dovrebbe rispondere 300 (scelta multipla).')),
      }
    default:
      return { title: check, message: failure ?? statusLabel(status) }
  }
}

/** Perché il file di descrizione non va bene: senza CORS, non JSON, non conforme allo schema, assente. */
function descriptionFileProblem(info: Info) {
  if (info.cors === 0) return t('Presente in /.well-known/gs1resolver e conforme allo schema GS1, ma senza l’intestazione CORS: le app web, compresa la test suite ufficiale, non possono leggerlo.')
  if (info.errors === 'JSON') return t('Presente in /.well-known/gs1resolver, ma non è un JSON valido.')
  if (info.errors) return t('Presente in /.well-known/gs1resolver, ma non conforme allo schema GS1.')
  return t('Non trovato in /.well-known/gs1resolver: è il file con cui un resolver si dichiara conforme a GS1.')
}

function statusLabel(status: Status) {
  switch (status) {
    case 'pass': return t('Superato')
    case 'warn': return t('Avviso')
    case 'fail': return t('Non superato')
    case 'skip': return t('Non eseguito')
  }
}

/** Dettagli tecnici: richiesta fatta, risposta, indirizzi attesi e ottenuti, errori di validazione. */
function details(info: Info): [string, string][] {
  const rows: [string, string][] = []
  if (info.url !== undefined) rows.push([t('Richiesta'), `${str(info.method) || 'HEAD'} ${str(info.url)}`])
  if (info.accept !== undefined) rows.push(['Accept', str(info.accept)])
  if (info.code !== undefined) rows.push([t('Risposta'), `HTTP ${str(info.code)}`])
  if (info.codeSlash !== undefined) rows.push([t('Con la barra finale'), `HTTP ${str(info.codeSlash)}`])
  if (info.href !== undefined) rows.push([t('Link atteso'), str(info.href)])
  if (info.location !== undefined && info.location !== '') rows.push(['Location', str(info.location)])
  if (info.methods) rows.push(['Access-Control-Allow-Methods', str(info.methods)])
  if (info.contentType !== undefined) rows.push(['Content-Type', str(info.contentType) || '—'])
  if (info.errors !== undefined && info.errors !== 'JSON') rows.push([t('Errori'), str(info.errors)])
  if (info.reason !== undefined) rows.push([t('Motivo'), str(info.reason)])
  return rows
}

function StatusIcon({ status }: { status: Status }) {
  const Icon = status === 'pass' ? CircleCheck : status === 'warn' ? TriangleAlert : status === 'fail' ? CircleX : CircleMinus
  return <Icon size={20} aria-label={statusLabel(status)} role="img" />
}

function hostOf(url: string) {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

type State = { phase: 'idle' } | { phase: 'running'; url: string } | { phase: 'done'; report: ResolverReport }

export function ResolverCheck({ initialUrl }: { initialUrl?: string }) {
  const scope = useRef<HTMLDivElement>(null)
  const [value, setValue] = useState(initialUrl ?? '')
  const [state, setState] = useState<State>({ phase: 'idle' })
  const [onlyIssues, setOnlyIssues] = useState(false)
  // Solo l'ultima verifica aggiorna il pannello (una precedente può arrivare dopo).
  const runId = useRef(0)
  const autoRun = useRef(false)

  function run(url: string) {
    const target = url.trim()
    if (!target) return
    const id = ++runId.current
    setOnlyIssues(false)
    setState({ phase: 'running', url: target })
    void checkResolver(target)
      // Modulo del toolkit non scaricato (es. offline): come un servizio non raggiungibile.
      .catch((): ResolverReport => ({ input: target, outcomes: [], failure: 'unavailable' }))
      .then((report) => {
        if (id === runId.current) setState({ phase: 'done', report })
      })
  }

  // Aperto da una scansione: la verifica parte subito (una sola volta, anche con StrictMode).
  useEffect(() => {
    if (!initialUrl || autoRun.current) return
    autoRun.current = true
    run(initialUrl)
  })

  const done = state.phase === 'done' ? state.report : null
  useGSAP(
    () => {
      if (!done) return
      const mm = gsap.matchMedia()
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        gsap.timeline({ defaults: { ease: 'power3.out' } })
          .from('.rc-verdict', { y: 16, opacity: 0, duration: 0.45 })
          .from('.rc-verdict-icon', { scale: 0.3, duration: 0.5, ease: 'back.out(2.4)' }, '<0.05')
          .from('.rc-group', { y: 14, opacity: 0, duration: 0.4, stagger: 0.06 }, '-=0.25')
      })
      return () => mm.revert()
    },
    { scope, dependencies: [done], revertOnUpdate: true },
  )

  return (
    <div className="resolver-check" ref={scope}>
      <p className="rc-lead">
        {t('Controlla se il resolver che risponde a un GS1 Digital Link rispetta lo standard GS1-Conformant resolver, con gli stessi controlli della GS1 Resolver Test Suite.')}
      </p>

      <form className="manual rc-form" onSubmit={(e) => { e.preventDefault(); run(value) }}>
        <input
          type="url"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={EXAMPLE}
          inputMode="url"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          aria-label={t('GS1 Digital Link da verificare')}
        />
        <button className="cta" type="submit" disabled={!value.trim() || state.phase === 'running'}>
          <ServerCog size={20} /> {t('Verifica il resolver')}
        </button>
        {!value.trim() && (
          <button className="text-link" type="button" onClick={() => setValue(EXAMPLE)}>{t('Usa il link di esempio di GS1')}</button>
        )}
      </form>

      {state.phase === 'running' && (
        <div className="result-card rc-running" role="status">
          <LoaderCircle size={22} className="spin" />
          <span>
            <strong>{t('Verifica in corso…')}</strong>
            <small>{t('Il servizio di verifica interroga il resolver di {host}: può servire fino a un minuto.', { host: hostOf(state.url) })}</small>
          </span>
        </div>
      )}

      {done && <Report report={done} onlyIssues={onlyIssues} onFilter={setOnlyIssues} onRetry={() => run(done.input)} />}
    </div>
  )
}

function Report({ report, onlyIssues, onFilter, onRetry }: { report: ResolverReport; onlyIssues: boolean; onFilter: (only: boolean) => void; onRetry: () => void }) {
  const summary = verdict(report)
  const issues = summary.warn + summary.fail
  const shown = onlyIssues ? report.outcomes.filter((o) => o.status === 'warn' || o.status === 'fail') : report.outcomes
  const host = hostOf(report.tested ?? report.input)
  const rdFile = report.outcomes.find((o) => o.check === 'rdFile')

  const failure =
    report.failure === 'busy'
      ? t('Troppe verifiche in poco tempo: riprova tra un minuto.')
      : report.failure === 'refused'
        ? t('Il servizio di verifica accetta solo GS1 Digital Link https:// su domini pubblici.')
        : report.failure === 'unavailable'
          ? t('Servizio di verifica non raggiungibile: controlla la connessione e riprova.')
          : null

  const heading = {
    pass: [t('Resolver conforme'), t('Superati tutti i controlli della GS1 Resolver Test Suite.')],
    mostly: [t('Resolver quasi conforme'), t('Superato il {percent}% dei controlli.', { percent: summary.percent })],
    partial: [t('Conformità parziale'), t('Superato il {percent}% dei controlli.', { percent: summary.percent })],
    fail: [t('Resolver non conforme'), t('Manca un requisito essenziale.')],
    invalid: [t('Link non verificabile'), t('Non è un GS1 Digital Link valido: il resolver non è stato interrogato.')],
  }[summary.level]

  return (
    <>
      {failure ? (
        <div className="result-card rc-verdict is-error" role="alert">
          <span className="rc-verdict-icon"><TriangleAlert size={26} /></span>
          <div>
            <h3>{t('Verifica non completata')}</h3>
            <p>{failure}</p>
            <button className="text-link" type="button" onClick={onRetry}><RotateCcw size={15} /> {t('Riprova')}</button>
          </div>
        </div>
      ) : (
        <div className={`result-card rc-verdict is-${summary.level}`} role="status">
          <span className="rc-verdict-icon">
            {summary.level === 'pass' ? <CircleCheck size={28} /> : summary.level === 'fail' || summary.level === 'invalid' ? <CircleX size={28} /> : <TriangleAlert size={26} />}
          </span>
          <div>
            <h3>{heading[0]}</h3>
            <p className="rc-host">{host}</p>
            <p>{heading[1]}</p>
            {summary.critical.length > 0 && (
              <ul>
                {summary.critical.includes('rdFile') && (
                  <li>{rdFile?.info.cors === 0 ? t('Il file di descrizione in /.well-known/gs1resolver non è leggibile dalle app web: manca l’intestazione CORS.') : t('Manca un file di descrizione valido in /.well-known/gs1resolver.')}</li>
                )}
                {summary.critical.includes('validLinkset') && <li>{t('Il resolver non restituisce un linkset valido.')}</li>}
              </ul>
            )}
            <p className="rc-counts">
              <span className="chip ok"><CircleCheck size={14} /> {t('{n} superati', { n: summary.pass })}</span>
              {summary.warn > 0 && <span className="chip warn"><TriangleAlert size={14} /> {t('{n} avvisi', { n: summary.warn })}</span>}
              {summary.fail > 0 && <span className="chip bad"><CircleX size={14} /> {t('{n} non superati', { n: summary.fail })}</span>}
              {summary.skip > 0 && <span className="chip"><CircleMinus size={14} /> {t('{n} non eseguiti', { n: summary.skip })}</span>}
            </p>
          </div>
        </div>
      )}

      {issues > 0 && !failure && (
        <div className="rc-filter" role="group" aria-label={t('Controlli da mostrare')}>
          <button type="button" aria-pressed={!onlyIssues} onClick={() => onFilter(false)}>{t('Tutti')}</button>
          <button type="button" aria-pressed={onlyIssues} onClick={() => onFilter(true)}>{t('Da sistemare ({n})', { n: issues })}</button>
        </div>
      )}

      {GROUPS.map((group) => {
        const items = shown.filter((o) => (GROUP_OF[o.check] ?? 'answers') === group)
        if (!items.length) return null
        return (
          <section key={group} className="rc-group">
            <h3 className="section-label">{groupTitle(group)}</h3>
            <ul className="result-card rc-list">
              {items.map((outcome, i) => {
                const { title, message } = describe(outcome)
                const rows = details(outcome.info)
                return (
                  <li key={`${outcome.check}-${i}`} className={`rc-item is-${outcome.status}`}>
                    <StatusIcon status={outcome.status} />
                    <div className="rc-text">
                      <strong className={GROUP_OF[outcome.check] === 'redirects' && outcome.check !== 'defaultTarget' ? 'mono' : undefined}>{title}</strong>
                      <p>{message}</p>
                      {rows.length > 0 && (
                        <details>
                          <summary>{t('Dettagli tecnici')}</summary>
                          <dl>
                            {rows.map(([label, text]) => (
                              <div key={label}>
                                <dt>{label}</dt>
                                <dd>{text}</dd>
                              </div>
                            ))}
                          </dl>
                        </details>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          </section>
        )
      })}

      <a className="result-card link-card rc-suite" href={suiteLink(report.tested ?? report.input)} target="_blank" rel="noreferrer">
        <span>
          <strong>{t('Apri nella test suite ufficiale GS1')}</strong>
          <small>ref.gs1.org/test-suites/resolver</small>
        </span>
        <ArrowUpRight size={20} />
      </a>
      <p className="rc-source">
        {t('Controlli della GS1 Resolver Test Suite (GS1, licenza Apache 2.0), eseguiti dal servizio di verifica dell’app. Gli esiti possono differire in pochi casi: la versione HTTP non è rilevabile e alcuni errori della suite sono corretti.')}
      </p>
    </>
  )
}
