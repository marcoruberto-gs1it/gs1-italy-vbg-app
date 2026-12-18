import { Component, type ErrorInfo, type ReactNode } from 'react'
import { RotateCcw } from 'lucide-react'
import { t } from '../i18n'
import { clearStoredHistory } from '../lib/history'

type Props = { children: ReactNode }
type State = { failed: boolean }

/**
 * Ultima difesa: un errore imprevisto nell'interfaccia mostra come ripartire invece di una pagina bianca.
 * Se l'errore dipende da dati salvati rovinati, la seconda azione riparte da una cronologia vuota.
 */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { failed: false }

  static getDerivedStateFromError(): State {
    return { failed: true }
  }

  override componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error('Errore nell’interfaccia', error, info.componentStack)
  }

  override render() {
    if (!this.state.failed) return this.props.children
    return (
      <main className="fatal" role="alert">
        <h1>{t('Qualcosa non ha funzionato')}</h1>
        <p>{t('Ricarica l’app per continuare. Le scansioni salvate restano su questo dispositivo.')}</p>
        <button className="cta" type="button" onClick={() => window.location.reload()}>
          <RotateCcw size={18} /> {t('Ricarica l’app')}
        </button>
        <button
          className="text-btn"
          type="button"
          onClick={() => {
            clearStoredHistory()
            window.location.reload()
          }}
        >
          {t('Svuota la cronologia e ricarica')}
        </button>
      </main>
    )
  }
}
