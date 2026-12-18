import basicSsl from '@vitejs/plugin-basic-ssl'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { defineConfig, loadEnv, type Plugin, type ProxyOptions } from 'vite'

/** Endpoint Verified by GS1 in lettura usati dall'app (gli stessi ammessi dal Worker). */
const VBG_PATH = /^\/api\/vbg\/(gtin|gln|sscc|grai|giai|gsrn|gdti|ginc|gsin|gcn|cpid|gmn|itip)\/$/

/** Versione leggibile (es. 1.0.1), da package.json: è quella mostrata agli utenti. */
const APP_RELEASE = (JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }).version
/** Codice della build: serve solo a capire se online c'è una versione più nuova. */
const APP_VERSION = process.env.GITHUB_SHA?.slice(0, 7) ?? `build-${new Date().toISOString().slice(0, 10)}`

/** Pubblica version.json: l'app lo confronta con la propria versione per capire se ce n'è una più nuova. */
const versionFile = (): Plugin => ({
  name: 'version-file',
  apply: 'build',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version: APP_VERSION, release: APP_RELEASE }) })
  },
})

// La fotocamera richiede HTTPS: con `npm run dev` il server è raggiungibile
// anche dal telefono in rete locale tramite un certificato self-signed.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const token = env.VBG_API_TOKEN
  // Worker con le API (controllo dei link, verifica dei resolver): quello pubblicato, oppure uno locale
  // avviato con `npm run worker:dev` e WORKER_URL=http://localhost:8787 in .env.local.
  const worker = env.WORKER_URL || 'https://gs1-vbg-scan.marco-ruberto.workers.dev'
  // L'Origin del server di sviluppo non è tra quelle ammesse dal Worker: si toglie, come farebbe un client senza browser.
  const toWorker: ProxyOptions = {
    target: worker,
    changeOrigin: true,
    configure: (proxy) => {
      proxy.on('proxyReq', (req) => {
        req.removeHeader('cookie')
        req.removeHeader('origin')
        req.removeHeader('referer')
      })
    },
  }

  if (!token) console.warn('\n⚠️  VBG_API_TOKEN mancante in .env.local: la verifica Verified by GS1 non funzionerà.\n')

  // L'API VbG non abilita il CORS: il browser chiama /api/vbg e il proxy inoltra la richiesta
  // aggiungendo il token lato server. In produzione serve un backend che faccia lo stesso.
  const vbgProxy: Record<string, ProxyOptions> = {
    // Il controllo dei siti malevoli usa la chiave Google custodita dal Worker pubblicato.
    '/api/linkcheck': toWorker,
    // La verifica dei resolver interroga siti esterni senza seguire i reindirizzamenti: la fa il Worker.
    '/api/resolvercheck': toWorker,
    // Le statistiche non passano dal server di sviluppo: le scansioni di prova non vanno in produzione (vedi sendEvent).
    '/api/vbg': {
      target: 'https://api.vbg.gs1it.org',
      changeOrigin: true,
      // Come il Worker: solo POST verso gli endpoint in lettura usati dall'app. Il server di sviluppo è raggiungibile
      // in rete locale e con `npm run tunnel`: senza questo filtro inoltrerebbe qualsiasi richiesta con il token.
      bypass: (req) => (req.method === 'POST' && VBG_PATH.test(req.url ?? '') ? undefined : false),
      rewrite: (path) => path.replace(/^\/api\/vbg/, '/v2'),
      configure: (proxy) => {
        proxy.on('proxyReq', (req) => {
          req.setHeader('Authorization', `Token ${token ?? ''}`)
          req.removeHeader('cookie')
          req.removeHeader('origin')
          req.removeHeader('referer')
        })
      },
    },
  }

  return {
    // Su GitHub Pages l'app vive in /<nome-repo>/: il workflow imposta BASE_PATH.
    base: process.env.BASE_PATH ?? '/',
    define: {
      __APP_VERSION__: JSON.stringify(APP_VERSION), __APP_RELEASE__: JSON.stringify(APP_RELEASE),
    },
    plugins: [react(), basicSsl(), versionFile()],
    // allowedHosts: consente il tunnel HTTPS di `npm run tunnel` (certificato valido → il permesso fotocamera resta salvato).
    server: { host: true, proxy: vbgProxy, allowedHosts: ['.trycloudflare.com'] },
    preview: { host: true, proxy: vbgProxy },
    worker: { format: 'es' },
  }
})
