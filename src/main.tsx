import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import gsap from 'gsap'
import './index.css'
import App from './App.tsx'
import { ErrorBoundary } from './components/ErrorBoundary'

// Le animazioni nominano anche elementi che ci sono solo in certi casi (barre dei codici lineari, simbolo 2D,
// foto del prodotto): un elemento assente si salta, senza avvisi in console.
gsap.config({ nullTargetWarn: false })

const root = document.getElementById('root')
if (!root) throw new Error('index.html: elemento #root mancante')

createRoot(root).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
