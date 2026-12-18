/**
 * Carica una risorsa una sola volta e la riusa. Se il caricamento fallisce (es. offline mentre un modulo
 * dell'app non è ancora stato scaricato) non resta in memoria l'errore: la richiesta successiva riprova.
 */
export function lazy<T>(load: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | null = null
  return () => {
    pending ??= load().catch((error: unknown) => {
      pending = null
      throw error
    })
    return pending
  }
}
