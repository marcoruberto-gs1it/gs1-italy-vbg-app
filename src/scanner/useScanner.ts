import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { checkDigitOk } from '../gs1/aiDictionary'
import { acquireCamera, listCameras, parkCamera, preferCamera, type CameraInfo } from './camera'
import { readingOrder } from './decodeImage'
import type { Binarizer, DecoderRequest, DecoderResponse, Hit, Quad } from './types'

/** decoder: il lettore dei barcode (WebAssembly nel worker) non si è caricato, per esempio senza rete. */
export type CameraError = 'insecure' | 'unsupported' | 'denied' | 'notfound' | 'busy' | 'decoder' | 'unknown'
export type CameraStatus = 'starting' | 'live' | 'error'

/**
 * Zoom dello scanner.
 * - device: zoom della fotocamera (Android e i browser che lo espongono); può passare da solo al teleobiettivo
 *   o all'ultra grandangolo, quindi ingrandisce con più dettaglio.
 * - crop: dove il browser non lo espone (per esempio iPhone), ingrandiamo l'immagine a schermo e leggiamo
 *   solo la parte ingrandita alla risoluzione piena della fotocamera.
 */
export type Zoom = { mode: 'device' | 'crop'; value: number; presets: number[] }

type Options = {
  /** Fotocamera accesa (scanner aperto). */
  enabled: boolean
  /** Decodifica attiva (nessun esito o pannello sopra lo scanner). */
  active: boolean
  /** Barcode letti (più di uno solo da un'etichetta con GS1-128), con la posizione sullo schermo. */
  onDetect: (hits: Hit[], quads: Quad[]) => void
  /** Barcode rilevati finora mentre si raccoglie un'etichetta (vuoto quando la raccolta si annulla). */
  onCollect?: (hits: Hit[], quads: Quad[]) => void
  /** Barcode appena letti da ignorare finché restano inquadrati (tornano leggibili dopo SKIP_GONE senza vederli). */
  skip?: string[]
}

/**
 * Dal fotogramma decodificato allo schermo: (sx, sy) è l'angolo del ritaglio nel video, f la riduzione applicata,
 * (vx, vy) l'angolo dell'area visibile nel video, k i pixel di schermo per pixel di video (zoom compreso).
 */
type FrameMap = { sx: number; sy: number; f: number; vx: number; vy: number; k: number; width: number; mirrored: boolean }

/**
 * Ciclo dei fotogrammi: ogni fotogramma si legge in un modo diverso, così un barcode che un modo perde lo legge
 * il successivo. "full" è tutta l'area visibile ridotta a MAX_SIDE; "center" è la zona del mirino alla
 * risoluzione piena della fotocamera (barcode piccoli o lontani). Scelto con un banco di prova di 288 scene
 * (EAN-13, GS1-128, ITF-14, GS1 DataBar, GS1 DataMatrix, QR Code con sfocatura, poco contrasto, luce irregolare,
 * inclinazione, dimensioni piccole): legge un terzo di scene in più della lettura singola a 1280 px con
 * LocalAverage, in meno tempo per fotogramma. La soglia fissa (FixedThreshold) tiene meglio la sfocatura;
 * LocalAverage con la pulizia del rumore (denoise) recupera i codici piccoli e inclinati e i 2D stampati male.
 */
type Pass = { region: 'full' | 'center'; binarizer?: Binarizer; denoise?: boolean }
const PASSES: Pass[] = [
  { region: 'center', binarizer: 'FixedThreshold' },
  { region: 'full', binarizer: 'FixedThreshold' },
  { region: 'center', denoise: true },
]
const passKey = (pass: Pass | null) => (pass ? `${pass.region}-${pass.binarizer ?? 'LocalAverage'}` : 'label')

const MAX_SIDE = 1280
const CENTER_MAX_SIDE = 1600
// Zona del mirino letta a piena risoluzione: quasi tutta la larghezza, una fascia alta poco meno di metà schermo.
const CENTER_W = 0.92
const CENTER_H = 0.44
const CENTER_Y = 0.46 // centro del mirino (vedi .finder in App.css)
const MIN_INTERVAL = 50
/**
 * Conferma prima di consegnare. EAN/UPC hanno una cifra di controllo debole: con un'immagine molto sfocata il
 * lettore può restituire un numero sbagliato che la supera (è successo nel banco di prova). ITF, Codabar,
 * Code 39 e Code 93 non hanno una cifra di controllo obbligatoria. Per questi barcode la stessa lettura deve
 * arrivare da due passaggi diversi del ciclo (errori diversi non producono lo stesso numero), oppure tre volte.
 * GS1-128, GS1 DataBar e i codici 2D hanno controlli robusti e passano subito.
 */
const NEEDS_CONFIRM = /EAN|UPC|Codabar|Code39|Code93|ITF/
const CONFIRM_WINDOW = 1500
/**
 * Un ITF-14 inclinato può essere letto a metà (10 cifre su 14) per diversi fotogrammi di fila. Un ITF che non è
 * un ITF-14 con cifra di controllo valida si consegna solo dopo più letture: nel frattempo arriva quasi sempre
 * quella completa, che passa prima. Un ITF di altra lunghezza resta comunque leggibile, con un attimo in più.
 */
const isPartialItf = (hit: Hit) => hit.format === 'ITF' && !(hit.text.length === 14 && checkDigitOk('01', hit.text))
const confirmed = (hit: Hit, c: { passes: Set<string>; count: number }) =>
  isPartialItf(hit) ? c.passes.size >= 2 && c.count >= 5 : c.passes.size >= 2 || c.count >= 3
/**
 * Etichetta logistica: con un GS1-128 (identificatore ]C1) nell'inquadratura si raccolgono per poco
 * tempo tutti i barcode visibili, perché i dati dell'articolo stanno spesso su 2–3 GS1-128. Con EAN,
 * QR Code e gli altri si consegna subito il primo barcode, come sempre (sullo scaffale ci sono i
 * barcode dei prodotti vicini).
 */
// Raccolta adattiva: almeno LABEL_MIN, si chiude LABEL_QUIET dopo l'ultimo barcode nuovo, mai oltre LABEL_MAX.
const LABEL_MIN = 900
const LABEL_QUIET = 700
const LABEL_MAX = 3000
// Durante la raccolta i fotogrammi si analizzano alla risoluzione piena della fotocamera: i GS1-128 di
// un'etichetta sono spesso densi e a 1280 px le barre più sottili si perdono.
const LABEL_MAX_SIDE = 2560
// …e si alternano due modi di separare barre e spazi: su un'immagine un po' sfocata uno legge quello che l'altro perde.
const LABEL_BINARIZERS: Binarizer[] = ['LocalAverage', 'FixedThreshold']
const isGs1128 = (hit: Hit) => hit.symbologyIdentifier === ']C1'
// Un barcode da ignorare torna leggibile quando non lo si vede per questo tempo (è uscito dall'inquadratura).
const SKIP_GONE = 1000

// Lo zoom scelto resta per tutta la sessione, anche chiudendo e riaprendo lo scanner.
let zoomWanted = 1

function classify(error: unknown): CameraError {
  const name = error instanceof DOMException ? error.name : (error as { name?: string })?.name
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') return 'denied'
  if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'DevicesNotFoundError') return 'notfound'
  if (name === 'NotReadableError' || name === 'AbortError' || name === 'TrackStartError') return 'busy'
  return 'unknown'
}

type Capabilities = MediaTrackCapabilities & { torch?: boolean; focusMode?: string[]; zoom?: { min: number; max: number; step?: number } }

/** iPhone e iPad (anche quando Safari si presenta come Mac): la torcia funziona anche se non compare tra le capacità. */
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)

/** Livelli di zoom proposti, come nell'app Fotocamera: ultra grandangolo se c'è, 1×, 2×, poi 3× o 5×. */
function devicePresets(min: number, max: number) {
  const presets = [min < 0.95 ? Math.round(min * 10) / 10 : null, 1, max >= 2 ? 2 : null, max >= 5 ? 5 : max >= 3 ? 3 : null]
  return presets.filter((v): v is number => v !== null && v >= min - 0.01 && v <= max + 0.01)
}

const watchedTracks = new WeakSet<MediaStreamTrack>()

/** Barcode e riquadri nell'ordine di lettura di un'etichetta (vedi byPosition), sempre allineati. */
function inReadingOrder(items: { hit: Hit; quad: Quad }[]) {
  const sorted = [...items].sort((a, b) => readingOrder(a.hit, b.hit))
  return { hits: sorted.map((i) => i.hit), quads: sorted.map((i) => i.quad) }
}

export function useScanner(videoRef: RefObject<HTMLVideoElement | null>, { enabled, active, onDetect, onCollect, skip }: Options) {
  const [status, setStatus] = useState<CameraStatus>('starting')
  const [error, setError] = useState<CameraError | null>(null)
  const [torch, setTorch] = useState({ available: false, on: false })
  const [mirrored, setMirrored] = useState(false)
  const [zoom, setZoomState] = useState<Zoom | null>(null)
  const [cameras, setCameras] = useState<CameraInfo[]>([])
  const [cameraId, setCameraId] = useState<string | undefined>()

  const workerRef = useRef<Worker | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const sessionRef = useRef(0)
  const activeRef = useRef(active)
  const onDetectRef = useRef(onDetect)
  const onCollectRef = useRef(onCollect)
  const pendingRef = useRef(new Map<number, (hits: Hit[]) => void>())
  const nextIdRef = useRef(1)
  // Letture in attesa di conferma: testo → passaggi che l'hanno letto, quante volte, ultima volta.
  const candidatesRef = useRef(new Map<string, { passes: Set<string>; count: number; at: number }>())
  const torchRef = useRef(torch)
  const zoomRef = useRef<Zoom | null>(null)
  // Barcode da ignorare → ultima volta che sono stati visti.
  const skipRef = useRef(new Map<string, number>())

  useEffect(() => {
    torchRef.current = torch
  }, [torch])

  useEffect(() => {
    const now = performance.now()
    skipRef.current = new Map((skip ?? []).map((text) => [text, now]))
  }, [skip])

  /*
   * I barcode da ignorare tornano leggibili solo se non si vedono per SKIP_GONE mentre lo scanner legge:
   * il tempo di avvio della fotocamera e le pause (esito, pannello aperto) non contano.
   */
  const refreshSkip = useCallback(() => {
    const now = performance.now()
    for (const text of skipRef.current.keys()) skipRef.current.set(text, now)
  }, [])

  useEffect(() => {
    onDetectRef.current = onDetect
    onCollectRef.current = onCollect
  }, [onDetect, onCollect])

  const updateZoom = useCallback((next: Zoom | null) => {
    zoomRef.current = next
    setZoomState(next)
  }, [])

  // La fotocamera non viene chiusa: resta disponibile per la prossima apertura senza nuove richieste di permesso.
  const stop = useCallback(() => {
    sessionRef.current += 1
    // La torcia si spegne con lo scanner: su Android resterebbe accesa anche con il video in pausa.
    const track = streamRef.current?.getVideoTracks()[0]
    if (track && torchRef.current.on) track.applyConstraints({ advanced: [{ torch: false } as MediaTrackConstraintSet] }).catch(() => {})
    parkCamera()
    streamRef.current = null
    if (videoRef.current) videoRef.current.srcObject = null
    setTorch({ available: false, on: false })
  }, [videoRef])

  /** Le letture in attesa si chiudono senza risultati (worker chiuso o fallito). */
  const settlePending = useCallback(() => {
    pendingRef.current.forEach((resolve) => resolve([]))
    pendingRef.current.clear()
  }, [])

  /*
   * Lettore dei barcode nel worker: creato all'apertura dello scanner (il WebAssembly si scarica mentre parte
   * la fotocamera) e ricreato da "Riprova" se non si è caricato. Se manca, lo scanner lo dice invece di
   * restare inquadrato senza leggere mai (es. modulo non scaricato perché la rete è caduta).
   */
  const createWorker = useCallback(() => {
    const worker = new Worker(new URL('./decoder.worker.ts', import.meta.url), { type: 'module' })
    const fail = () => {
      worker.terminate()
      if (workerRef.current !== worker) return
      workerRef.current = null
      settlePending()
      stop()
      setError('decoder')
      setStatus('error')
    }
    worker.onmessage = ({ data }: MessageEvent<DecoderResponse>) => {
      if (data.type === 'error') return fail()
      if (data.type !== 'result') return
      pendingRef.current.get(data.id)?.(data.hits)
      pendingRef.current.delete(data.id)
    }
    worker.onerror = (event) => {
      event.preventDefault()
      fail()
    }
    workerRef.current = worker
    return worker
  }, [settlePending, stop])

  useEffect(() => {
    createWorker()
    return () => {
      workerRef.current?.terminate()
      workerRef.current = null
      settlePending()
    }
  }, [createWorker, settlePending])

  const decode = useCallback(
    (request: DecoderRequest, transfer: Transferable[] = []) => {
      const worker = workerRef.current ?? createWorker()
      return new Promise<Hit[]>((resolve) => {
        pendingRef.current.set(request.id, resolve)
        worker.postMessage(request, transfer)
      })
    },
    [createWorker],
  )

  const start = useCallback(async () => {
    const session = ++sessionRef.current
    setError(null)
    setStatus('starting')
    if (!window.isSecureContext) {
      setError('insecure')
      setStatus('error')
      return
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('unsupported')
      setStatus('error')
      return
    }
    try {
      const stream = await acquireCamera()
      if (session !== sessionRef.current) return
      const track = stream.getVideoTracks()[0]
      // Uno stream senza video non serve allo scanner: lo si tratta come fotocamera non trovata.
      if (!track) throw new DOMException('Nessuna traccia video', 'NotFoundError')
      streamRef.current = stream
      const capabilities = (track.getCapabilities?.() ?? {}) as Capabilities
      const settings = track.getSettings()
      if (capabilities.focusMode?.includes('continuous')) {
        track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] }).catch(() => {})
      }
      const front = settings.facingMode === 'user'
      const supported = navigator.mediaDevices.getSupportedConstraints?.() as { torch?: boolean } | undefined
      setTorch({ available: capabilities.torch === true || (isIOS() && !front && supported?.torch === true), on: false })
      setMirrored(front)

      // Zoom: quello della fotocamera se c'è davvero, altrimenti l'ingrandimento dell'immagine.
      const range = capabilities.zoom
      if (range && range.max >= 1.5) {
        const presets = devicePresets(range.min, range.max)
        const value = presets.includes(zoomWanted) ? zoomWanted : 1
        if (value !== (settings as { zoom?: number }).zoom) {
          await track.applyConstraints({ advanced: [{ zoom: value } as MediaTrackConstraintSet] }).catch(() => {})
        }
        updateZoom({ mode: 'device', value, presets })
      } else {
        const short = Math.min(settings.width ?? 0, settings.height ?? 0)
        const presets = short >= 1080 ? [1, 2, 3] : [1, 2]
        updateZoom({ mode: 'crop', value: presets.includes(zoomWanted) ? zoomWanted : 1, presets })
      }

      setCameraId(settings.deviceId)
      listCameras().then(
        (list) => session === sessionRef.current && setCameras(list),
        () => {},
      )

      if (!watchedTracks.has(track)) {
        watchedTracks.add(track)
        // 'ended' arriva solo se la fotocamera viene tolta dall'esterno (altra app, scollegata).
        track.addEventListener('ended', () => {
          if (streamRef.current?.getVideoTracks()[0] === track) {
            setError('busy')
            setStatus('error')
          }
        })
      }

      const video = videoRef.current
      if (!video) return
      video.srcObject = stream
      video.muted = true
      video.setAttribute('playsinline', '')
      await video.play().catch(() => {})
      if (!activeRef.current) video.pause()
      if (session === sessionRef.current) setStatus('live')
    } catch (err) {
      if (session !== sessionRef.current) return
      setError(window.isSecureContext ? classify(err) : 'insecure')
      setStatus('error')
    }
  }, [videoRef, updateZoom])

  // Avvio, arresto quando la pagina è nascosta, ripresa quando torna visibile.
  useEffect(() => {
    if (!enabled) return
    // L'effetto sincronizza un sistema esterno (la fotocamera): start() azzera anche lo stato di errore.
    // oxlint-disable-next-line react/set-state-in-effect
    void start()
    const onVisibility = () => {
      if (document.hidden) stop()
      else void start()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      stop()
      setStatus('starting')
    }
  }, [enabled, start, stop])

  // Il video resta acceso (ripresa istantanea) ma si congela mentre l'esito è a schermo.
  useEffect(() => {
    activeRef.current = active
    const video = videoRef.current
    if (!video || !streamRef.current) return
    if (active) {
      candidatesRef.current.clear()
      refreshSkip()
      void video.play().catch(() => {})
    } else {
      video.pause()
    }
  }, [active, videoRef, refreshSkip])

  // Ciclo di decodifica: un solo fotogramma in volo verso il worker alla volta.
  useEffect(() => {
    if (status !== 'live') return
    let raf = 0
    let busy = false
    let last = 0
    let stopped = false
    let pass = 0
    // Barcode raccolti da un'etichetta con GS1-128: testo → lettura, posizione, quante volte visto.
    let label: { start: number; lastNew: number; seen: Map<string, { hit: Hit; quad: Quad; count: number }> } | null = null
    const labelDone = (now: number) => Boolean(label && (now - label.start >= LABEL_MAX || (now - label.start >= LABEL_MIN && now - label.lastNew >= LABEL_QUIET)))
    const canvas = document.createElement('canvas')

    const deliver = (items: { hit: Hit; quad: Quad }[]) => {
      if (!items.length) return
      activeRef.current = false
      label = null
      const { hits, quads } = inReadingOrder(items)
      onDetectRef.current(hits, quads)
    }
    // Fine della raccolta: i barcode da confermare (vedi NEEDS_CONFIRM) valgono solo se letti almeno due volte.
    const closeLabel = () => {
      if (!label) return
      const seen = [...label.seen.values()]
      // Un ITF letto a metà: si scarta se c'è la lettura completa, altrimenti deve ripetersi più volte.
      const partOfFull = (hit: Hit) => seen.some((o) => o.hit !== hit && o.hit.format === 'ITF' && o.hit.text.includes(hit.text))
      const items = seen.filter((i) =>
        isPartialItf(i.hit) ? !partOfFull(i.hit) && i.count >= 3 : !NEEDS_CONFIRM.test(i.hit.format) || i.count > 1,
      )
      label = null
      deliver(items)
    }
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    refreshSkip()

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick)
      const video = videoRef.current
      // Scanner in pausa (esito o pannello aperto): la raccolta in corso si annulla.
      if (!activeRef.current && label) {
        label = null
        onCollectRef.current?.([], [])
      }
      if (label && labelDone(now) && !busy) return closeLabel()
      if (busy || !ctx || !video || !activeRef.current || now - last < MIN_INTERVAL || video.readyState < 2) return
      const vw = video.videoWidth
      const vh = video.videoHeight
      const ew = video.clientWidth
      const eh = video.clientHeight
      if (!vw || !vh || !ew || !eh) return
      last = now

      // Area visibile (object-fit: cover), ristretta dallo zoom sull'immagine quando la fotocamera non ha zoom.
      const z = zoomRef.current?.mode === 'crop' ? zoomRef.current.value : 1
      const k = Math.max(ew / vw, eh / vh) * z
      const visW = ew / k
      const visH = eh / k
      const vx = (vw - visW) / 2
      const vy = (vh - visH) / 2

      // Durante la raccolta di un'etichetta: tutta l'area, alla risoluzione piena. Altrimenti il ciclo dei passaggi.
      const step = label ? null : (PASSES[pass++ % PASSES.length] ?? null)
      let [sx, sy, sw, sh] = [vx, vy, visW, visH]
      if (step?.region === 'center') {
        sw = visW * CENTER_W
        sh = Math.min(visH, visH * CENTER_H)
        sx = vx + (visW - sw) / 2
        sy = Math.max(vy, Math.min(vy + visH - sh, vy + visH * CENTER_Y - sh / 2))
      }
      const maxSide = label ? LABEL_MAX_SIDE : step?.region === 'center' ? CENTER_MAX_SIDE : MAX_SIDE
      const f = Math.min(1, maxSide / Math.max(sw, sh))
      canvas.width = Math.round(sw * f)
      canvas.height = Math.round(sh * f)
      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height)
      const frame = ctx.getImageData(0, 0, canvas.width, canvas.height)
      const map: FrameMap = { sx, sy, f, vx, vy, k, width: ew, mirrored }

      busy = true
      const id = nextIdRef.current++
      const binarizer = label ? LABEL_BINARIZERS[id % LABEL_BINARIZERS.length] : step?.binarizer
      const request: DecoderRequest = { type: 'frame', id, width: frame.width, height: frame.height, buffer: frame.data.buffer, binarizer, denoise: step?.denoise }
      void decode(request, [frame.data.buffer]).then((hits) => {
        busy = false
        if (stopped || !activeRef.current) return
        const toScreen = ({ x, y }: { x: number; y: number }) => {
          const ex = (map.sx + x / map.f - map.vx) * map.k
          return { x: map.mirrored ? map.width - ex : ex, y: (map.sy + y / map.f - map.vy) * map.k }
        }
        const quadOf = ({ position: p }: Hit): Quad => ({
          topLeft: toScreen(p.topLeft),
          topRight: toScreen(p.topRight),
          bottomRight: toScreen(p.bottomRight),
          bottomLeft: toScreen(p.bottomLeft),
        })

        // Barcode appena letti ancora inquadrati: si ignorano (e si ricorda che ci sono ancora). Il tempo è
        // quello del fotogramma, non della risposta: la prima lettura aspetta anche il caricamento del lettore.
        const t = performance.now()
        for (const [text, seen] of skipRef.current) if (now - seen > SKIP_GONE) skipRef.current.delete(text)
        if (skipRef.current.size) {
          hits = hits.filter((hit) => {
            if (!skipRef.current.has(hit.text)) return true
            skipRef.current.set(hit.text, now)
            return false
          })
        }

        // Etichetta con GS1-128: si raccolgono i barcode visibili fino alla fine della finestra.
        if (!label && hits.some(isGs1128)) label = { start: now, lastNew: now, seen: new Map() }
        if (label) {
          for (const hit of hits) {
            const known = label.seen.get(hit.text)
            if (!known) label.lastNew = performance.now()
            label.seen.set(hit.text, { hit, quad: quadOf(hit), count: (known?.count ?? 0) + 1 })
          }
          // Evidenziazione dal vivo: i barcode visti finora, nell'ordine di lettura dell'etichetta.
          const { hits: ordered, quads } = inReadingOrder([...label.seen.values()])
          onCollectRef.current?.(ordered, quads)
          if (labelDone(performance.now())) closeLabel()
          return
        }

        // Il primo barcode con controlli robusti passa subito; gli altri aspettano la conferma (vedi NEEDS_CONFIRM).
        const candidates = candidatesRef.current
        for (const [text, c] of candidates) if (t - c.at > CONFIRM_WINDOW) candidates.delete(text)
        for (const hit of hits) {
          if (!NEEDS_CONFIRM.test(hit.format)) return deliver([{ hit, quad: quadOf(hit) }])
          const c = candidates.get(hit.text) ?? { passes: new Set<string>(), count: 0, at: t }
          c.passes.add(passKey(step))
          c.count += 1
          c.at = t
          candidates.set(hit.text, c)
          if (confirmed(hit, c)) return deliver([{ hit, quad: quadOf(hit) }])
        }
      })
    }
    raf = requestAnimationFrame(tick)
    return () => {
      stopped = true
      cancelAnimationFrame(raf)
      // Raccolta interrotta (cambio fotocamera, app in background, errore): via i riquadri a schermo.
      if (label) onCollectRef.current?.([], [])
    }
  }, [status, mirrored, decode, videoRef, refreshSkip])

  const toggleTorch = useCallback(async () => {
    const track = streamRef.current?.getVideoTracks()[0]
    if (!track || !torch.available) return
    const next = !torch.on
    try {
      await track.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] })
      setTorch({ available: true, on: next })
    } catch {
      setTorch({ available: false, on: false })
    }
  }, [torch])

  const setZoom = useCallback(
    async (value: number) => {
      const current = zoomRef.current
      if (!current || current.value === value) return
      zoomWanted = value
      if (current.mode === 'device') {
        const track = streamRef.current?.getVideoTracks()[0]
        try {
          await track?.applyConstraints({ advanced: [{ zoom: value } as MediaTrackConstraintSet] })
        } catch {
          return
        }
      }
      updateZoom({ ...current, value })
    },
    [updateZoom],
  )

  /** Passa a un'altra fotocamera: viene ricordata anche per le prossime aperture. */
  const selectCamera = useCallback(
    async (deviceId: string) => {
      if (deviceId === cameraId) return
      const track = streamRef.current?.getVideoTracks()[0]
      if (track && torchRef.current.on) await track.applyConstraints({ advanced: [{ torch: false } as MediaTrackConstraintSet] }).catch(() => {})
      zoomWanted = 1
      sessionRef.current += 1
      streamRef.current = null
      if (videoRef.current) videoRef.current.srcObject = null
      preferCamera(deviceId)
      await start()
    },
    [cameraId, start, videoRef],
  )

  return { status, error, torch, mirrored, zoom, cameras, cameraId, retry: start, toggleTorch, setZoom, selectCamera }
}
