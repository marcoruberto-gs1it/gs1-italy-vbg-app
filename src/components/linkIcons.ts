/*
 * Un'icona vettoriale (lucide) per ogni tipo di link GS1 (vocabolario GS1, https://ref.gs1.org/voc/),
 * nella sezione Link del produttore. Un tipo non elencato prende l'icona generica del link.
 */
import {
  Apple, BadgeCheck, BadgePercent, BookOpen, ChefHat, CirclePlay, CircleQuestionMark, ClipboardList, ClipboardPen,
  FileText, Globe, Info, Leaf, LifeBuoy, Link2, MessageSquareText, PackageOpen, Pill, Rocket, Route, Share2,
  ShieldAlert, Siren, Smartphone, Store, Wheat,
  type LucideIcon,
} from 'lucide-react'

const ICONS: Record<string, LucideIcon> = {
  pip: Info,
  defaultLink: Globe,
  hasRetailers: Store,
  recipeInfo: ChefHat,
  productSustainabilityInfo: Leaf,
  sustainabilityInfo: Leaf,
  whatsInTheBox: PackageOpen,
  epil: Pill,
  smpc: FileText,
  instructions: BookOpen,
  quickStartGuide: Rocket,
  allergenInfo: Wheat,
  nutritionalInfo: Apple,
  promotion: BadgePercent,
  support: LifeBuoy,
  faqs: CircleQuestionMark,
  review: MessageSquareText,
  certificationInfo: BadgeCheck,
  safetyInfo: ShieldAlert,
  recallStatus: Siren,
  traceability: Route,
  relatedVideo: CirclePlay,
  socialMedia: Share2,
  registerProduct: ClipboardPen,
  masterData: ClipboardList,
  appDownload: Smartphone,
}

/** Icona del primo tipo di link (es. gs1:pip → Info). */
export function linkIcon(types: string[]): LucideIcon {
  const short = types[0]?.replace(/^gs1:/, '') ?? ''
  return ICONS[short] ?? Link2
}
