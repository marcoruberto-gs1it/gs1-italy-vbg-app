/// <reference lib="webworker" />
import { prepareZXingModule, readBarcodes, type ReaderOptions } from 'zxing-wasm/reader'
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url'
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
      text: hit.text,
      format: hit.format,
      symbologyIdentifier: hit.symbologyIdentifier,
      position: hit.position,
      symbol: hit.symbol?.width ? { width: hit.symbol.width, height: hit.symbol.height, data: new Uint8ClampedArray(hit.symbol.data) } : undefined,
    }))
  // Un ITF inclinato può essere letto anche a metà (10 cifre invece di 14): se nella stessa immagine c'è la
  // lettura completa, quella parziale si scarta.
  return hits.filter((hit) => hit.format !== 'ITF' || !hits.some((other) => other !== hit && other.format === 'ITF' && other.text.includes(hit.text)))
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
      hits = await read(data.blob, options)
      if (!hits.length) hits = await read(data.blob, { ...options, binarizer: 'FixedThreshold' })
    }
    post({ type: 'result', id: data.id, hits })
  } catch (error) {
    post({ type: 'result', id: data.id, hits: [], error: String(error) })
  }
}
