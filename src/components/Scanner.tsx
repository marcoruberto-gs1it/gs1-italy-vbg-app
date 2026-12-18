import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { CameraOff, Check, Flashlight, FlashlightOff, ImageUp, Keyboard, RotateCcw, SwitchCamera, X } from 'lucide-react'
import type { CameraInfo } from '../scanner/camera'
import type { Hit, Quad } from '../scanner/types'
import { useScanner, type CameraError } from '../scanner/useScanner'
import { locale, t } from '../i18n'

/** Segna un testo da tradurre senza tradurlo subito. */
const k = (s: string) => s

/** Titolo e spiegazione per ogni problema della fotocamera (tradotti al momento dell'uso). */
const cameraMessages: Record<CameraError, [string, string]> = {
  denied: [k('Accesso alla fotocamera negato'), k('Consentilo nelle impostazioni del browser, poi riprova.')],
  insecure: [k('Serve una connessione sicura'), k('Apri l’app da un indirizzo https:// o da localhost.')],
  notfound: [k('Nessuna fotocamera trovata'), k('Collega una fotocamera o inserisci il codice a mano.')],
  busy: [k('Fotocamera occupata'), k('Chiudi le altre app che la stanno usando, poi riprova.')],
  decoder: [k('Lettore dei barcode non disponibile'), k('Non è stato possibile caricarlo: controlla la connessione, poi riprova.')],
  unsupported: [k('Browser non compatibile'), k('Aggiorna il browser o inserisci il codice a mano.')],
  unknown: [k('Fotocamera non avviata'), k('Riprova, oppure inserisci il codice a mano.')],
}

/** Nome di ogni obiettivo posteriore riconosciuto dal nome che gli dà il sistema (iPhone). */
const lensNames: Record<CameraInfo['lens'], string> = {
  main: k('Posteriore'),
  ultra: k('Ultra grandangolo'),
  tele: k('Teleobiettivo'),
  multi: k('Posteriore automatica'),
  unknown: k('Fotocamera'),
}

/** Fotocamere in un ordine leggibile (prima le posteriori) con un nome comprensibile, numerato se si ripete. */
function namedCameras(list: CameraInfo[]) {
  const facingOrder = { back: 0, unknown: 1, front: 2 }
  const lensOrder = { main: 0, ultra: 1, tele: 2, multi: 3, unknown: 4 }
  const sorted = [...list].sort((a, b) => facingOrder[a.facing] - facingOrder[b.facing] || lensOrder[a.lens] - lensOrder[b.lens])
  const base = (c: CameraInfo) => (c.facing === 'front' ? t('Frontale') : c.facing === 'back' ? t(lensNames[c.lens]) : c.label || t('Fotocamera'))
  const totals = new Map<string, number>()
  sorted.forEach((c) => totals.set(base(c), (totals.get(base(c)) ?? 0) + 1))
  const seen = new Map<string, number>()
  return sorted.map((c) => {
    const name = base(c)
    const n = (seen.get(name) ?? 0) + 1
    seen.set(name, n)
    return { ...c, name: (totals.get(name) ?? 0) > 1 ? `${name} ${n}` : name }
  })
}

/** Fattore di zoom come lo scrive l'app Fotocamera: 0,5× · 1× · 2×. */
const zoomLabel = (value: number) => `${new Intl.NumberFormat(locale(), { maximumFractionDigits: 1 }).format(value)}×`

type Props = {
  paused: boolean
  /** Barcode letti: più di uno quando l'inquadratura contiene un'etichetta logistica (GS1-128). */
  onRead: (hits: Hit[], center: { x: number; y: number }) => void
  onClose: () => void
  onManual: () => void
  onImage: () => void
  onIssue: (issue: CameraError | null) => void
  /** Indicazione in alto (es. quando si legge l'altro barcode di un articolo). */
  hint?: string
  /** Barcode appena letti: ignorati finché restano inquadrati. */
  skip?: string[]
}

/** Rettangolo che contiene tutti i quadrilateri. */
function enclosing(quads: Quad[]): Quad {
  const points = quads.flatMap((q) => [q.topLeft, q.topRight, q.bottomRight, q.bottomLeft])
  const xs = points.map((p) => p.x)
  const ys = points.map((p) => p.y)
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  return { topLeft: { x: left, y: top }, topRight: { x: right, y: top }, bottomRight: { x: right, y: bottom }, bottomLeft: { x: left, y: bottom } }
}

/** Riquadro di un barcode rilevato: per i barcode lineari zxing dà la linea di lettura, si allarga un poco. */
function markStyle(q: Quad): CSSProperties {
  const xs = [q.topLeft.x, q.topRight.x, q.bottomRight.x, q.bottomLeft.x]
  const ys = [q.topLeft.y, q.topRight.y, q.bottomRight.y, q.bottomLeft.y]
  const width = Math.max(...xs) - Math.min(...xs) + 16
  const height = Math.max(Math.max(...ys) - Math.min(...ys) + 16, 40)
  return { left: (Math.min(...xs) + Math.max(...xs)) / 2 - width / 2, top: (Math.min(...ys) + Math.max(...ys)) / 2 - height / 2, width, height }
}

function quadStyle(q: Quad, linear: boolean): CSSProperties {
  const xs = [q.topLeft.x, q.topRight.x, q.bottomRight.x, q.bottomLeft.x]
  const ys = [q.topLeft.y, q.topRight.y, q.bottomRight.y, q.bottomLeft.y]
  const pad = 14
  const width = Math.max(Math.max(...xs) - Math.min(...xs) + pad * 2, 64)
  // Per i codici lineari zxing restituisce solo la linea di scansione: estendiamo il riquadro all'altezza tipica delle barre.
  const height = Math.max(Math.max(...ys) - Math.min(...ys) + pad * 2, linear ? width * 0.5 : 48)
  const left = (Math.min(...xs) + Math.max(...xs)) / 2 - width / 2
  const top = (Math.min(...ys) + Math.max(...ys)) / 2 - height / 2
  return { left, top, width, height, margin: 0 }
}

export function Scanner({ paused, onRead, onClose, onManual, onImage, onIssue, hint, skip }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const sectionRef = useRef<HTMLElement>(null)
  const [lock, setLock] = useState<{ quad: Quad; linear: boolean } | null>(null)
  // Barcode rilevati in un'etichetta (più di uno): ognuno evidenziato e numerato come nel risultato.
  const [marks, setMarks] = useState<Quad[]>([])
  const onCollect = useCallback((_hits: Hit[], quads: Quad[]) => setMarks(quads), [])

  const onDetect = useCallback(
    (hits: Hit[], quads: Quad[]) => {
      const [first] = hits
      if (!first || !quads.length) return
      // Il mirino si aggancia all'area che contiene tutti i barcode letti.
      const quad = quads.length === 1 && quads[0] ? quads[0] : enclosing(quads)
      setMarks(quads.length > 1 ? quads : [])
      setLock({ quad, linear: hits.length > 1 || !/QR|Matrix|Aztec|PDF417|MaxiCode/i.test(first.format) })
      navigator.vibrate?.(hits.length > 1 ? [35, 60, 35] : 35)
      // Le coordinate sono relative allo scanner, non al video: con lo zoom sull'immagine il video è ingrandito.
      const rect = sectionRef.current?.getBoundingClientRect()
      const cx = (quad.topLeft.x + quad.topRight.x + quad.bottomRight.x + quad.bottomLeft.x) / 4
      const cy = (quad.topLeft.y + quad.topRight.y + quad.bottomRight.y + quad.bottomLeft.y) / 4
      onRead(hits, { x: cx + (rect?.left ?? 0), y: cy + (rect?.top ?? 0) })
    },
    [onRead],
  )

  const camera = useScanner(videoRef, { enabled: true, active: !paused && !lock, onDetect, onCollect, skip })
  const [cameraMenu, setCameraMenu] = useState(false)
  const cameras = namedCameras(camera.cameras)
  const live = camera.status === 'live'

  // Con una sola fotocamera per lato (anteriore e posteriore) basta un tocco per passare all'altra; con più obiettivi si sceglie da un elenco.
  const switchCamera = () => {
    if (cameras.length === 2) {
      const other = cameras.find((c) => c.deviceId !== camera.cameraId)
      if (other) void camera.selectCamera(other.deviceId)
    } else setCameraMenu((open) => !open)
  }

  useEffect(() => {
    if (!cameraMenu) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setCameraMenu(false)
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [cameraMenu])

  // Zoom sull'immagine (dove la fotocamera non ne ha uno suo): si ingrandisce il video, il lettore legge la stessa area.
  const crop = camera.zoom?.mode === 'crop' ? camera.zoom.value : 1
  const videoStyle: CSSProperties | undefined = crop > 1 ? { transform: `scale(${camera.mirrored ? -crop : crop}, ${crop})` } : undefined

  // Quando si torna allo scanner dopo un esito, il mirino si riapre.
  const [wasPaused, setWasPaused] = useState(paused)
  if (paused !== wasPaused) {
    setWasPaused(paused)
    if (!paused) {
      setLock(null)
      setMarks([])
    }
  }

  useEffect(() => {
    onIssue(camera.status === 'live' ? null : camera.error)
  }, [camera.status, camera.error, onIssue])

  const errorText = camera.error ? cameraMessages[camera.error] : null

  return (
    <section ref={sectionRef} className={`scanner ${camera.mirrored ? 'is-mirrored' : ''}`} aria-label={t('Scanner')}>
      <video ref={videoRef} className="scanner-video" style={videoStyle} autoPlay muted playsInline />

      {camera.status !== 'error' && (
        // Mentre si raccoglie un'etichetta il mirino si allarga a tutti i barcode rilevati, così nessuno resta in ombra.
        <div
          className={`finder ${lock ? 'is-locked' : ''} ${marks.length > 1 ? 'is-collecting' : ''} ${camera.status === 'live' ? 'is-live' : ''}`}
          style={lock ? quadStyle(lock.quad, lock.linear) : marks.length > 1 ? quadStyle(enclosing(marks), false) : undefined}
          aria-hidden="true"
        >
          <i className="c tl" />
          <i className="c tr" />
          <i className="c br" />
          <i className="c bl" />
          <span className="beam" />
        </div>
      )}
      {marks.length > 0 && (
        <div className="marks" aria-hidden="true">
          {marks.map((q, i) => (
            <span key={i} className="mark" style={markStyle(q)}>
              <b>{i + 1}</b>
            </span>
          ))}
        </div>
      )}
      {marks.length > 0 && !lock && (
        <p className="pill is-count" role="status">
          {marks.length === 1 ? t('1 barcode rilevato · tieni fermo il telefono') : t('{n} barcode rilevati · tieni fermo il telefono', { n: marks.length })}
        </p>
      )}
      {lock && <div className="flash" aria-hidden="true" />}

      <header className="scanner-top">
        <button className="glass" type="button" onClick={onClose} aria-label={t('Chiudi lo scanner')}>
          <X size={22} />
        </button>
        {hint && <p className="scanner-hint" role="status">{hint}</p>}
        {live && cameras.length > 1 && (
          <button
            className={`glass scanner-switch ${cameraMenu ? 'is-on' : ''}`}
            type="button"
            onClick={switchCamera}
            aria-label={t('Cambia fotocamera')}
            aria-expanded={cameras.length > 2 ? cameraMenu : undefined}
          >
            <SwitchCamera size={21} />
          </button>
        )}
      </header>

      {cameraMenu && live && (
        <>
          <div className="camera-menu-backdrop" onClick={() => setCameraMenu(false)} aria-hidden="true" />
          <div className="camera-menu" role="dialog" aria-label={t('Scegli la fotocamera')}>
            <p className="camera-menu-title">{t('Fotocamera')}</p>
            {cameras.map((c) => {
              const current = c.deviceId === camera.cameraId
              return (
                <button
                  key={c.deviceId}
                  type="button"
                  className={current ? 'is-current' : ''}
                  aria-current={current || undefined}
                  onClick={() => {
                    setCameraMenu(false)
                    void camera.selectCamera(c.deviceId)
                  }}
                >
                  <span>{c.name}</span>
                  {current && <Check size={18} strokeWidth={2.4} />}
                </button>
              )
            })}
          </div>
        </>
      )}

      {camera.status === 'starting' && <div className="pill">{t('Avvio fotocamera…')}</div>}

      {errorText && (
        <div className="camera-error" role="alert">
          <CameraOff size={28} strokeWidth={1.6} />
          <h1>{t(errorText[0])}</h1>
          <p>{t(errorText[1])}</p>
          <div className="row">
            <button className="btn btn-light" type="button" onClick={() => void camera.retry()}>
              <RotateCcw size={17} /> {t('Riprova')}
            </button>
            <button className="btn btn-ghost" type="button" onClick={onManual}>
              <Keyboard size={17} /> {t('Inserisci')}
            </button>
          </div>
        </div>
      )}

      {live && camera.zoom && camera.zoom.presets.length > 1 && (
        <div className="zoom-bar" role="group" aria-label={t('Zoom')}>
          {camera.zoom.presets.map((value) => {
            const active = camera.zoom?.value === value
            return (
              <button
                key={value}
                type="button"
                className={active ? 'is-active' : ''}
                aria-pressed={active}
                aria-label={t('Zoom {n}', { n: zoomLabel(value) })}
                onClick={() => void camera.setZoom(value)}
              >
                {zoomLabel(value)}
              </button>
            )
          })}
        </div>
      )}

      <nav className="scanner-dock" aria-label={t('Strumenti')}>
        <button className="glass" type="button" onClick={onImage} aria-label={t('Leggi da una foto')}>
          <ImageUp size={21} />
        </button>
        {camera.torch.available ? (
          <button className={`glass glass-lg ${camera.torch.on ? 'is-on' : ''}`} type="button" onClick={() => void camera.toggleTorch()} aria-label={camera.torch.on ? t('Spegni la torcia') : t('Accendi la torcia')} aria-pressed={camera.torch.on}>
            {camera.torch.on ? <Flashlight size={24} /> : <FlashlightOff size={24} />}
          </button>
        ) : (
          <span className="dock-spacer" />
        )}
        <button className="glass" type="button" onClick={onManual} aria-label={t('Inserisci un codice')}>
          <Keyboard size={21} />
        </button>
      </nav>
    </section>
  )
}
