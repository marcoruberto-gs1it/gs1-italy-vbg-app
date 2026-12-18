import type { Scan } from '../components/scan'

/** Cronologia delle scansioni: solo su questo dispositivo, al massimo HISTORY_SIZE voci. */
export const HISTORY_KEY = 'vbg-history-v2'
export const HISTORY_SIZE = 30

const KINDS = new Set(['gs1', 'url', 'text'])

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** Campo (AI) letto: i quattro testi che l'interfaccia mostra sempre. */
const isField = (value: unknown) =>
  isRecord(value) && typeof value.ai === 'string' && typeof value.label === 'string' && typeof value.value === 'string' && typeof value.display === 'string'

/**
 * Una voce salvata è usabile se ha la forma minima di una scansione. Il localStorage può contenere dati
 * di versioni precedenti, rovinati o scritti da altro: una voce sbagliata non deve bloccare l'app.
 */
export function isStoredScan(value: unknown): value is Scan {
  if (!isRecord(value)) return false
  return (
    typeof value.id === 'string' &&
    typeof value.raw === 'string' &&
    typeof value.format === 'string' &&
    typeof value.at === 'number' &&
    typeof value.kind === 'string' &&
    KINDS.has(value.kind) &&
    Array.isArray(value.fields) &&
    value.fields.every(isField) &&
    (value.primary === undefined || isField(value.primary)) &&
    (value.url === undefined || typeof value.url === 'string') &&
    (value.vbg === undefined || (isRecord(value.vbg) && Array.isArray(value.vbg.links))) &&
    (value.barcodes === undefined || Array.isArray(value.barcodes))
  )
}

export function readHistory(): Scan[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]')
    return Array.isArray(stored) ? stored.filter(isStoredScan).slice(0, HISTORY_SIZE) : []
  } catch {
    return []
  }
}

export function saveHistory(history: Scan[]) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(0, HISTORY_SIZE)))
  } catch {
    /* archiviazione non disponibile o piena */
  }
}

export function clearStoredHistory() {
  try {
    localStorage.removeItem(HISTORY_KEY)
  } catch {
    /* archiviazione non disponibile */
  }
}
