import type { DecoderResponse, Hit } from './types'

/** Ordine di lettura di un'etichetta: dall'alto in basso, poi da sinistra a destra. */
export const readingOrder = (a: Hit, b: Hit) => a.position.topLeft.y - b.position.topLeft.y || a.position.topLeft.x - b.position.topLeft.x

export const byPosition = (hits: Hit[]) => [...hits].sort(readingOrder)

/**
 * Decodifica una foto in un worker dedicato, chiuso subito dopo: tutti i barcode trovati, dall'alto in basso.
 * Nessun barcode → elenco vuoto. Lettore non caricato o foto illeggibile → errore, da distinguere per l'utente.
 */
export function decodeImage(blob: Blob): Promise<Hit[]> {
  const worker = new Worker(new URL('./decoder.worker.ts', import.meta.url), { type: 'module' })
  return new Promise<Hit[]>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<DecoderResponse>) => {
      if (data.type === 'ready') return
      worker.terminate()
      if (data.type === 'error') reject(new Error(data.message))
      else if (data.error && !data.hits.length) reject(new Error(data.error))
      else resolve(byPosition(data.hits))
    }
    worker.onerror = (event) => {
      event.preventDefault()
      worker.terminate()
      reject(new Error(event.message || 'Lettore dei barcode non disponibile'))
    }
    worker.postMessage({ type: 'file', id: 1, blob })
  })
}
