/*
 * Validazione dei due schemi JSON usati dalla GS1 Resolver Test Suite, scritta a mano perché nei Worker
 * non si possono compilare validatori (niente eval). Stesse regole degli schemi ufficiali, con le stesse
 * espressioni regolari e come li applica la suite (AJV, strict: false, formati non controllati):
 * - file di descrizione del resolver: https://ref.gs1.org/standards/resolver/description-file-schema (1.2.0)
 * - linkset: https://gs1.github.io/linkset/gs1-linkset-schema.json
 * Restituiscono gli errori nel formato di AJV ("<percorso> <messaggio>"); nessun errore = valido.
 */

type Json = unknown
type Obj = Record<string, Json>

const MAX_ERRORS = 6

const isObject = (v: Json): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
/** Percorso JSON Pointer, come instancePath di AJV. */
const at = (path: string, key: string | number) => `${path}/${String(key).replace(/~/g, '~0').replace(/\//g, '~1')}`

class Errors {
  readonly list: string[] = []
  add(path: string, message: string) {
    if (this.list.length < MAX_ERRORS) this.list.push(`${path || '/'} ${message}`)
  }
  string(v: Json, path: string) {
    if (typeof v !== 'string') this.add(path, 'must be string')
    return typeof v === 'string'
  }
  boolean(v: Json, path: string) {
    if (typeof v !== 'boolean') this.add(path, 'must be boolean')
  }
  pattern(v: Json, path: string, re: RegExp) {
    if (this.string(v, path) && !re.test(v as string)) this.add(path, `must match pattern "${re.source}"`)
  }
  object(v: Json, path: string): v is Obj {
    if (!isObject(v)) this.add(path, 'must be object')
    return isObject(v)
  }
  array(v: Json, path: string): v is Json[] {
    if (!Array.isArray(v)) this.add(path, 'must be array')
    return Array.isArray(v)
  }
  required(o: Obj, path: string, keys: string[]) {
    for (const key of keys) if (!(key in o)) this.add(path, `must have required property '${key}'`)
  }
  /** Proprietà facoltative: si controlla solo se presenti. */
  optional(o: Obj, path: string, rules: Record<string, (v: Json, path: string) => void>) {
    for (const [key, rule] of Object.entries(rules)) if (key in o) rule(o[key], at(path, key))
  }
}

/* ───────── File di descrizione del resolver (/.well-known/gs1resolver) ───────── */

const PRIMARY_KEYS = new Set(['all', '01', '8006', '8013', '8010', '410', '411', '412', '413', '414', '415', '417', '8017', '8018', '255', '00', '253', '401', '402', '8003', '8004'])
const PREFIX = /^[a-zA-Z_][A-Za-z0-9_-]*?:$/u

export function descriptionFileErrors(data: Json): string[] {
  const e = new Errors()
  if (!e.object(data, '')) return e.list
  e.required(data, '', ['resolverRoot', 'supportedPrimaryKeys'])
  const str = (v: Json, p: string) => void e.string(v, p)
  const strings = (v: Json, p: string) => {
    if (e.array(v, p)) v.forEach((item, i) => e.string(item, at(p, i)))
  }
  e.optional(data, '', {
    resolverRoot: str,
    supportedPrimaryKeys: (v, p) => {
      if (!e.array(v, p)) return
      v.forEach((item, i) => {
        if (e.string(item, at(p, i)) && !PRIMARY_KEYS.has(item as string)) e.add(at(p, i), 'must be equal to one of the allowed values')
      })
    },
    name: str,
    supportedLinkType: (v, p) => {
      if (!e.array(v, p)) return
      // Lo schema non dà un tipo agli elementi: si controllano solo le proprietà degli oggetti.
      v.forEach((item, i) => {
        if (isObject(item)) e.optional(item, at(p, i), { namespace: str, prefix: (x, q) => e.pattern(x, q, PREFIX) })
      })
    },
    linkTypeDefaultCanBeLinkset: (v, p) => e.boolean(v, p),
    supportedContextValuesEnumerated: strings,
    supportedContextValuesExternal: (v, p) => {
      if (!e.array(v, p)) return
      v.forEach((item, i) => {
        if (e.object(item, at(p, i))) e.optional(item, at(p, i), { nameOfList: str, url: str })
      })
    },
    contact: (v, p) => {
      if (!e.object(v, p)) return
      e.optional(v, p, {
        fn: str,
        hasAddress: (a, q) => {
          if (e.object(a, q)) e.optional(a, q, { streetAddress: str, locality: str, region: str, 'postal-code': str })
        },
      })
    },
    extensionProfile: str,
    jsonLdContextLocation: str,
  })
  return e.list
}

/* ───────── Linkset (RFC 9264, profilo GS1) ───────── */

const ANCHOR = /^https?:\/\/[a-zA-z0-9./]+/u
/** Chiavi dei tipi di link: parole minuscole (relazioni IANA) oppure URI. Le CURIE come "gs1:pip" non sono ammesse. */
const LINK_TYPE = /(?!(anchor|itemDescription|description))^([a-z-]+$)|(^https?:\/\/[a-zA-z0-9./]+$)/u
const HREF = /^https?:\/\/[a-zA-z0-9./]+/u
const HREFLANG = /(^\w{2}$)|(^\w{2}-\w{2}$)/u
const MEDIA_TYPE = /\w+\/[-+.\w]+/u
const LINK_KEYS = new Set(['href', 'title', 'hreflang', 'type', 'context', 'fwqs', 'public'])
const CONTEXT_KEYS = new Set(['anchor', 'itemDescription', 'description'])

function linkObjectErrors(e: Errors, link: Json, path: string) {
  if (!e.object(link, path)) return
  e.required(link, path, ['href', 'title'])
  for (const key of Object.keys(link)) if (!LINK_KEYS.has(key)) e.add(path, `must NOT have additional properties (${key})`)
  e.optional(link, path, {
    href: (v, p) => e.pattern(v, p, HREF),
    title: (v, p) => void e.string(v, p),
    hreflang: (v, p) => {
      if (e.array(v, p)) v.forEach((item, i) => e.pattern(item, at(p, i), HREFLANG))
    },
    type: (v, p) => e.pattern(v, p, MEDIA_TYPE),
    context: (v, p) => void e.array(v, p),
    fwqs: (v, p) => e.boolean(v, p),
    public: (v, p) => e.boolean(v, p),
  })
}

export function linksetErrors(data: Json): string[] {
  const e = new Errors()
  if (!e.object(data, '')) return e.list
  e.required(data, '', ['linkset'])
  for (const key of Object.keys(data)) if (key !== 'linkset') e.add('', `must NOT have additional properties (${key})`)
  const linkset = data.linkset
  if (linkset === undefined || !e.array(linkset, '/linkset')) return e.list
  linkset.forEach((item, i) => {
    const path = at('/linkset', i)
    if (!e.object(item, path)) return
    e.required(item, path, ['anchor'])
    e.optional(item, path, {
      anchor: (v, p) => e.pattern(v, p, ANCHOR),
      itemDescription: (v, p) => void e.string(v, p),
      description: (v, p) => void e.string(v, p),
    })
    for (const [key, links] of Object.entries(item)) {
      if (CONTEXT_KEYS.has(key)) continue
      if (!LINK_TYPE.test(key)) {
        e.add(path, `must NOT have additional properties (${key})`)
        continue
      }
      const p = at(path, key)
      if (e.array(links, p)) links.forEach((link, j) => linkObjectErrors(e, link, at(p, j)))
    }
  })
  return e.list
}
