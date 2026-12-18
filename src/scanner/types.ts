export type Point = { x: number; y: number }
export type Quad = { topLeft: Point; topRight: Point; bottomRight: Point; bottomLeft: Point }

/** Matrice dei moduli del simbolo letto (solo codici 2D): 0 = modulo scuro. */
export type SymbolMatrix = { width: number; height: number; data: Uint8ClampedArray }

export type Hit = {
  text: string
  format: string
  symbologyIdentifier: string
  position: Quad
  symbol?: SymbolMatrix
}

/** Soglia per separare barre e spazi: ognuna legge immagini che le altre perdono (sfocate, poco contrastate, con riflessi). */
export type Binarizer = 'LocalAverage' | 'GlobalHistogram' | 'FixedThreshold'

export type DecoderRequest =
  /** denoise: ripulisce i codici 2D stampati male o a punti (Data Matrix incisi, QR rovinati). */
  | { type: 'frame'; id: number; width: number; height: number; buffer: ArrayBuffer; binarizer?: Binarizer; denoise?: boolean }
  | { type: 'file'; id: number; blob: Blob }

export type DecoderResponse =
  | { type: 'ready' }
  | { type: 'error'; message: string }
  | { type: 'result'; id: number; hits: Hit[]; error?: string }
