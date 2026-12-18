import { Info, Link2 } from 'lucide-react'
import { describe, expect, it } from 'vitest'
import OFFICIAL from '../gs1/gs1-ai-codes.json'
import { PRIMARY_KEYS } from '../gs1/aiDictionary'
import { aiIcon } from './aiIcons'
import { groupDigits } from './digits'
import { encodeEan } from './ean'
import { linkIcon } from './linkIcons'

describe('barre EAN', () => {
  it('codifica EAN-13 ed EAN-8 con la larghezza standard (95 e 67 moduli)', () => {
    expect(encodeEan('8001234567897')?.bits).toHaveLength(95)
    expect(encodeEan('96385074')?.bits).toHaveLength(67)
  })
  it('rifiuta lunghezze diverse e caratteri non numerici', () => {
    expect(encodeEan('800123456789')).toBeNull()
    expect(encodeEan('80012345678A7')).toBeNull()
    expect(encodeEan('')).toBeNull()
  })
  it('usa la parità giusta per la prima cifra (EAN-13 che inizia con 0 = UPC-A)', () => {
    // Con la prima cifra 0 le sei cifre di sinistra sono tutte a parità dispari (L): stessi moduli di un UPC-A.
    const bits = encodeEan('0012345678905')?.bits ?? ''
    expect(bits.slice(3, 10)).toBe('0001101') // 0 in parità L
  })
})

describe('cifre raggruppate', () => {
  it('raggruppa come sotto le barre', () => {
    expect(groupDigits('8001234567897')).toEqual(['8', '001234', '567897'])
    expect(groupDigits('96385074')).toEqual(['9638', '5074'])
    expect(groupDigits('18001234567893')).toEqual(['1', '800123', '456789', '3'])
    expect(groupDigits('380012345678901238')).toEqual(['3', '80012345', '67890123', '8'])
    expect(groupDigits('123456789012')).toEqual(['12345', '67890', '12'])
  })
})

describe('icone', () => {
  it('ogni AI ufficiale ha un’icona e le chiavi primarie ne hanno una specifica', () => {
    for (const ai of OFFICIAL.codes) expect(aiIcon(ai), ai).toBeTypeOf('object')
    const generic = Object.keys(PRIMARY_KEYS).filter((ai) => aiIcon(ai) === Info)
    expect(generic).toEqual([])
  })
  it('ogni tipo di link con un nome italiano ha un’icona specifica', () => {
    const named = ['pip', 'hasRetailers', 'recipeInfo', 'productSustainabilityInfo', 'whatsInTheBox', 'epil', 'smpc', 'instructions', 'allergenInfo', 'nutritionalInfo', 'promotion', 'support', 'review', 'certificationInfo', 'safetyInfo', 'traceability', 'defaultLink', 'relatedVideo', 'socialMedia', 'recallStatus', 'registerProduct', 'faqs', 'quickStartGuide', 'sustainabilityInfo']
    expect(named.filter((type) => linkIcon([`gs1:${type}`]) === Link2)).toEqual([])
    expect(linkIcon(['gs1:sconosciuto'])).toBe(Link2)
    expect(linkIcon([])).toBe(Link2)
  })
})
