import { describe, expect, it } from 'vitest'
import { escapeGs1Hri } from './hri'

const GS = String.fromCharCode(29)
const bytes = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0))

// HRI e byte come li restituisce zxing-wasm 3.1.4 per simboli GS1 generati con questi dati (verificato).
describe('HRI GS1 con parentesi nei valori', () => {
  it('distingue la "(" del lotto dall\'inizio di un AI', () => {
    expect(escapeGs1Hri('(01)09506000134352(10)A(1)B', bytes('010950600013435210A(1)B'))).toBe('(01)09506000134352(10)A\\(1)B')
  })
  it('non inventa un AI (21) che è solo testo del lotto', () => {
    expect(escapeGs1Hri('(01)09506000134352(10)X(21)123', bytes('010950600013435210X(21)123'))).toBe('(01)09506000134352(10)X\\(21)123')
  })
  it('segue i separatori GS tra AI a lunghezza variabile', () => {
    expect(escapeGs1Hri('(01)09506000134352(10)A(1)B(21)S1', bytes(`010950600013435210A(1)B${GS}21S1`))).toBe('(01)09506000134352(10)A\\(1)B(21)S1')
  })
  it('lascia com\'è un HRI senza parentesi nei dati o che non si allinea', () => {
    expect(escapeGs1Hri('(01)09506000134352(17)251231(10)AB', bytes('01095060001343521725123110AB'))).toBe('(01)09506000134352(17)251231(10)AB')
    expect(escapeGs1Hri('(01)09506000134352(10)A(1)B', bytes('020950600013435210A(1)B'))).toBe('(01)09506000134352(10)A(1)B')
    expect(escapeGs1Hri('(01)09506000134352(10)A(1)B', bytes('010950600013435210A(1)BC'))).toBe('(01)09506000134352(10)A(1)B')
  })
})
