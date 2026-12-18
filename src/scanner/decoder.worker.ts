/// <reference lib="webworker" />
import { prepareZXingModule, readBarcodes, type ReaderOptions } from 'zxing-wasm/reader'
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url'
import { escapeGs1Hri } from './hri'
import type { DecoderRequest, DecoderResponse, Hit } from './types'

const ready = prepareZXingModule({
  overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path) },
  fireImmediately: true,
})

const options: ReaderOptions = {
  formats: [
    'EAN13', 'EAN8', 'UPCA', 'UPCE', 'Code128', 'Code39', 'Code93', 'Codabar', 'ITF',
    'DataBar', 'DataBarExpanded', 'DataBarLimited', 'QRCode', 'MicroQRCode', 'DataMatrix', 'Aztec', 'PDF417', 'MaxiCode',
  ],
  tryHarder: true,
  tryRotate: true,
  tryInvert: true,
  textMode: 'HRI',
  // Più barcode nella stessa immagine: un'etichetta logistica ha spesso 2–3 GS1-128 (vedi useScanner).
  maxNumberOfSymbols: 8,
}

const post = (message: DecoderResponse) => self.postMessage(message)

ready.then(() => post({ type: 'ready' }), (error: unknown) => post({ type: 'error', message: String(error) }))

async function read(input: Blob | ImageData, opts: ReaderOptions): Promise<Hit[]> {
  const seen = new Set<string>()
  const hits = (await readBarcodes(input, opts))
    .filter((result) => result.isValid && result.text && !seen.has(result.text) && seen.add(result.text))
    .map((hit) => ({
      // Dati GS1: HRI con le "(" dei valori distinte da quelle degli AI (vedi escapeGs1Hri).
      text: hit.contentType === 'GS1' ? escapeGs1Hri(hit.text, hit.bytes) : hit.text,
      format: hit.format,
      symbologyIdentifier: hit.symbologyIdentifier,
      position: hit.position,
      symbol: hit.symbol?.width ? { width: hit.symbol.width, height: hit.symbol.height, data: new Uint8ClampedArray(hit.symbol.data) } : undefined,
    }))
  // Un ITF inclinato può essere letto anche a metà (10 cifre invece di 14): se nella stessa immagine c'è la
  // lettura completa, quella parziale si scarta.
  return hits.filter((hit) => hit.format !== 'ITF' || !hits.some((other) => other !== hit && other.format === 'ITF' && other.text.includes(hit.text)))
}

/** Lato più lungo di una foto passata al lettore: le foto da 12 MP restano intere, quelle enormi si riducono. */
const PHOTO_MAX_SIDE = 4096

/**
 * Foto → pixel con il decoder del browser, che legge anche WebP, AVIF e (su Safari) HEIC e applica
 * l'orientamento EXIF. Se il browser non può, si passa il file al lettore (JPEG, PNG, GIF, BMP).
 */
async function pixelsOf(blob: Blob): Promise<ImageData | Blob> {
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas === 'undefined') return blob
  let bitmap: ImageBitmap | undefined
  try {
    bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' })
    const f = Math.min(1, PHOTO_MAX_SIDE / Math.max(bitmap.width, bitmap.height))
    const width = Math.max(1, Math.round(bitmap.width * f))
    const height = Math.max(1, Math.round(bitmap.height * f))
    const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })
    if (!ctx) return blob
    ctx.drawImage(bitmap, 0, 0, width, height)
    return ctx.getImageData(0, 0, width, height)
  } catch {
    return blob
  } finally {
    bitmap?.close()
  }
}

self.onmessage = async ({ data }: MessageEvent<DecoderRequest>) => {
  try {
    await ready
    let hits: Hit[]
    if (data.type === 'frame') {
      const image = new ImageData(new Uint8ClampedArray(data.buffer), data.width, data.height)
      hits = await read(image, {
        ...options,
        ...(data.binarizer && { binarizer: data.binarizer }),
        ...(data.denoise && { tryDenoise: true }),
      })
    } else {
      // Foto: se la soglia standard non trova nulla si riprova con quella fissa, che regge meglio le foto mosse o sfocate.
      const image = await pixelsOf(data.blob)
      hits = await read(image, options)
      if (!hits.length) hits = await read(image, { ...options, binarizer: 'FixedThreshold' })
    }
    post({ type: 'result', id: data.id, hits })
  } catch (error) {
    post({ type: 'result', id: data.id, hits: [], error: String(error) })
  }
}
