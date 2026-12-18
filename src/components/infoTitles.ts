import type { InfoTopic } from './Chrome'
import { t } from '../i18n'

/** Titolo di ogni scheda informativa, tradotto al momento dell'uso. Separato da InfoSheets.tsx, che esporta solo componenti. */
export const infoTitles: Record<InfoTopic, string> = {
  get codes() {
    return t('Cosa puoi leggere')
  },
  get how() {
    return t('Come funziona')
  },
  vbg: 'Verified by GS1',
}
