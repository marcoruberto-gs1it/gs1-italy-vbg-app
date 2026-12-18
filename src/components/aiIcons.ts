/*
 * Un'icona vettoriale (lucide) per ogni Application Identifier GS1: aiuta a riconoscere a colpo d'occhio
 * il tipo di dato (data, peso, lotto, luogo…) nella sezione Dettagli. L'elenco segue gli intervalli di
 * aiDictionary.ts; un AI non elencato prende l'icona generica.
 */
import {
  Activity, Anchor, Award, Baby, Banknote, Barcode, Beaker, Beef, Boxes, Building2, CalendarClock, CalendarDays,
  CalendarHeart, CalendarX2, ClipboardList, Code, Cog, Cpu, CreditCard, DoorOpen, Factory, FileText, Fingerprint,
  FlaskConical, Globe, Handshake, Hash, History, Hourglass, Info, Landmark, Layers, Link, LocateFixed, Lock, Mail,
  Map as MapIcon, MapPin, Package, PackageOpen, Palette, PenLine, Percent, Phone, Pill, Puzzle, Receipt, Recycle, RefreshCw,
  Route, Ruler, ScanLine, Scroll, Shield, Signature, Smartphone, Snowflake, SquareDashed, Stamp, Star, Store, Tag,
  Thermometer, Ticket, TriangleAlert, Truck, User, UserRound, Weight, Wheat, Fish, Sprout, BadgeCheck, Gauge,
  type LucideIcon,
} from 'lucide-react'

/** AI esatti. */
const EXACT: Record<string, LucideIcon> = {
  '00': Boxes,
  '01': Barcode,
  '02': PackageOpen,
  '03': Barcode,
  '10': Layers,
  '11': Factory,
  '12': Receipt,
  '13': Package,
  '15': CalendarHeart,
  '16': Store,
  '17': CalendarX2,
  '20': Palette,
  '21': Fingerprint,
  '22': Palette,
  '235': Fingerprint,
  '240': Tag,
  '241': Tag,
  '242': Tag,
  '243': Package,
  '250': Fingerprint,
  '251': Link,
  '253': FileText,
  '254': MapPin,
  '255': Ticket,
  '30': Hash,
  '37': Boxes,
  '400': ClipboardList,
  '401': Truck,
  '402': Truck,
  '403': Route,
  '420': Mail,
  '421': Mail,
  '427': MapIcon,
  '4300': Building2,
  '4301': User,
  '4308': Phone,
  '4309': LocateFixed,
  '4310': Building2,
  '4311': User,
  '4318': Mail,
  '4319': Phone,
  '4320': FileText,
  '4321': TriangleAlert,
  '4322': DoorOpen,
  '4323': PenLine,
  '4324': Truck,
  '4325': Truck,
  '4326': CalendarDays,
  '7001': Shield,
  '7002': Beef,
  '7003': Hourglass,
  '7004': Activity,
  '7005': Fish,
  '7006': Snowflake,
  '7007': Wheat,
  '7008': Fish,
  '7009': Anchor,
  '7010': Sprout,
  '7011': FlaskConical,
  '7020': RefreshCw,
  '7021': Gauge,
  '7022': History,
  '7023': Cog,
  '7040': Stamp,
  '7041': Truck,
  '7240': FileText,
  '7241': ScanLine,
  '7242': Hash,
  '7258': Baby,
  '7259': Baby,
  '8001': Scroll,
  '8002': Smartphone,
  '8003': Recycle,
  '8004': Cog,
  '8005': Banknote,
  '8006': Puzzle,
  '8007': Landmark,
  '8008': Factory,
  '8009': Gauge,
  '8010': Cpu,
  '8011': Cpu,
  '8012': Code,
  '8013': Cpu,
  '8014': Fingerprint,
  '8017': UserRound,
  '8018': UserRound,
  '8019': Hash,
  '8020': Receipt,
  '8026': Puzzle,
  '8030': Signature,
  '8040': Smartphone,
  '8041': Smartphone,
  '8042': CreditCard,
  '8043': CreditCard,
  '8110': Ticket,
  '8111': Star,
  '8112': Ticket,
  '8200': Link,
  '90': Handshake,
}

/** Misure a quattro cifre (31xx–36xx): la terza cifra non conta, le prime tre dicono la grandezza. */
const MEASURES: Record<string, LucideIcon> = {
  '310': Weight, '311': Ruler, '312': Ruler, '313': Ruler, '314': SquareDashed, '315': Beaker, '316': Beaker,
  '320': Weight, '321': Ruler, '322': Ruler, '323': Ruler, '324': Ruler, '325': Ruler, '326': Ruler, '327': Ruler,
  '328': Ruler, '329': Ruler, '330': Weight, '331': Ruler, '332': Ruler, '333': Ruler, '334': SquareDashed,
  '335': Beaker, '336': Beaker, '337': Weight, '340': Weight, '341': Ruler, '342': Ruler, '343': Ruler, '344': Ruler,
  '345': Ruler, '346': Ruler, '347': Ruler, '348': Ruler, '349': Ruler, '350': SquareDashed, '351': SquareDashed,
  '352': SquareDashed, '353': SquareDashed, '354': SquareDashed, '355': SquareDashed, '356': Weight, '357': Weight,
}

export function aiIcon(ai: string): LucideIcon {
  if (EXACT[ai]) return EXACT[ai]
  const p3 = ai.slice(0, 3)
  if (ai.length === 4 && MEASURES[p3]) return MEASURES[p3]
  if (/^36\d\d$/.test(ai)) return Beaker // volumi
  if (/^39[0-3]\d$/.test(ai) || /^395\d$/.test(ai)) return Banknote // importi e prezzi
  if (/^394\d$/.test(ai)) return Percent // sconto del coupon
  if (/^41\d$/.test(ai)) return MapPin // GLN
  if (/^42[2-6]$/.test(ai)) return Globe // paesi
  if (/^43[0-1][2-7]$/.test(ai)) return MapPin // indirizzi di consegna e di reso
  if (/^433\d$/.test(ai)) return Thermometer // temperature
  if (/^703\d$/.test(ai)) return BadgeCheck // trasformatori approvati
  if (/^71\d$/.test(ai)) return Pill // codici sanitari nazionali
  if (/^723\d$/.test(ai)) return Award // certificazioni
  if (/^725\d$/.test(ai)) return /^725[01]$/.test(ai) ? CalendarClock : User // dati della persona
  if (/^9[1-9]$/.test(ai)) return Lock // informazioni interne dell'azienda
  return Info
}
