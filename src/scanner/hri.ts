const GS = 0x1d
const OPEN = 0x28 // "("

/**
 * HRI GS1 senza ambiguità. zxing scrive "(01)…(10)A(1)B" anche quando la "(" fa parte del valore del
 * lotto, e "(10)X(21)123" sembrerebbe contenere un AI (21) che non c'è. I dati del simbolo invece non
 * hanno parentesi attorno agli AI: si leggono insieme all'HRI e le "(" che stanno nei dati diventano
 * "\(" (la forma con escape che usano la GS1 Barcode Syntax Engine e il resto dell'app).
 * Se HRI e dati non si allineano si restituisce l'HRI com'è.
 */
export function escapeGs1Hri(hri: string, bytes: Uint8Array): string {
  if (!bytes.includes(OPEN)) return hri
  const data = Array.from(bytes, (b) => String.fromCharCode(b)).join('')
  let h = 0
  let p = 0
  let out = ''
  while (h < hri.length) {
    const element = /^\((\d{2,4})\)/.exec(hri.slice(h))
    if (!element) return hri
    const [marker, ai = ''] = element
    if (!data.startsWith(ai, p)) return hri
    out += marker
    h += marker.length
    p += ai.length
    // Valore: i caratteri uguali nei due testi. Una "(" solo nell'HRI è l'inizio dell'AI successivo.
    while (h < hri.length && p < data.length && data.charCodeAt(p) !== GS && hri.charAt(h) === data.charAt(p)) {
      out += hri.charAt(h) === '(' ? '\\(' : hri.charAt(h)
      h++
      p++
    }
    if (data.charCodeAt(p) === GS) p++
  }
  return p === data.length ? out : hri
}
