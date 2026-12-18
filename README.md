# VbG Scan · GS1 Italy

Web app mobile per leggere codici a barre 1D e 2D e interpretarne i dati GS1. La home mostra lo stato dello scanner e le schede informative; lo scanner si apre a schermo intero e, quando riconosce un codice, il mirino si aggancia al simbolo e l'app passa alla scheda con i dati letti.

## Interfaccia

- `src/components/Home.tsx`: card di stato (scanner pronto o fotocamera non attiva), ultima scansione, schede informative e footer.
- `src/components/Chrome.tsx`: header con logo GS1 Italy e menu, menu laterale, barra di navigazione in basso, footer con i riferimenti.
- `src/components/InfoSheets.tsx`: infografiche "Cosa puoi leggere", "Come funziona" e "Verified by GS1".
- `src/components/Illustrations.tsx`: illustrazioni e icone SVG in palette GS1 (blu `#002C6C`, arancio `#F26334`).
- Le animazioni usano GSAP (`@gsap/react`) e rispettano l'impostazione di sistema che riduce il movimento.
- Il logo in `src/assets/gs1-italy-logo.png` è quello pubblicato su gs1it.org.

## Avvio

```sh
npm install
npm run dev
```

Il server di sviluppo usa HTTPS con un certificato self-signed ed è esposto in rete locale: apri dal telefono l'indirizzo `Network` mostrato da Vite e accetta l'avviso del certificato. I browser consentono la fotocamera solo su HTTPS o `localhost`.

### Controlli sul codice

```sh
npm run build   # TypeScript in modalità strict (anche noUncheckedIndexedAccess) e build
npm run lint    # oxlint: errori di correttezza, codice sospetto, regole degli hook React
npm test        # vitest: logica GS1, Verified by GS1, sicurezza dei link, scanner, Worker
npx tsc -p tsconfig.worker.json --noEmit   # tipi del Worker
```

Tutti e quattro devono passare senza errori né avvisi. I test usano solo dati di fantasia (GTIN di esempio GS1 con prefisso 950, domini `example.com`).

### Permesso fotocamera

L'app chiede la fotocamera una sola volta per sessione (`src/scanner/camera.ts`): lo stream viene riusato a ogni apertura dello scanner, la fotocamera scelta viene ricordata e viene rilasciata solo dopo 90 secondi di inattività o quando l'app va in background. Se il browser salva il permesso, non viene più chiesto neanche nelle visite successive.

Chrome **non salva** il permesso sui siti con certificato non valido, come il certificato autofirmato del server di sviluppo aperto dal telefono. Per provare da telefono con un certificato valido:

```sh
npm run dev       # in un terminale
npm run tunnel    # in un altro: stampa un indirizzo https://….trycloudflare.com
```

Per l'esperienza a schermo intero completa, su telefono usa "Aggiungi a schermata Home": il manifest apre l'app in modalità `fullscreen`. Nel browser l'app chiede lo schermo intero al primo tocco, dove il browser lo consente (Android sì, iPhone no).

## Come funziona

- **Lettura**: [zxing-wasm](https://github.com/Sec-ant/zxing-wasm) (zxing-cpp in WebAssembly) in un Web Worker. Viene decodificata solo l'area visibile a schermo, un fotogramma alla volta. Il file `.wasm` viene servito dall'app, senza CDN.
  - **Ciclo dei fotogrammi** (`PASSES` in `src/scanner/useScanner.ts`): ogni fotogramma si legge in un modo diverso. Zona del mirino alla risoluzione piena con soglia fissa (FixedThreshold), tutta l'area visibile a 1280 px con soglia fissa, zona del mirino con LocalAverage e pulizia del rumore (`tryDenoise`). Il ciclo è stato scelto con un banco di prova di 288 scene sintetiche (EAN-13, GS1-128, ITF-14, GS1 DataBar, GS1 DataMatrix, QR Code; sfocatura, poco contrasto, luce irregolare, inclinazione, barcode piccoli). Legge il 48% delle scene contro il 36% della lettura precedente (tutta l'area a 1280 px con LocalAverage), con un tempo medio per fotogramma di circa 50 ms invece di 79 ms. Sugli EAN-13 si passa dal 21% al 52%.
  - **Conferma delle letture deboli**: EAN/UPC hanno una cifra di controllo debole (nel banco di prova un EAN molto sfocato è stato letto con un numero sbagliato ma con cifra valida); ITF, Codabar, Code 39 e Code 93 non ne hanno una obbligatoria. Questi barcode si consegnano solo se la stessa lettura arriva da due passaggi diversi del ciclo, oppure tre volte entro 1,5 s. GS1-128, GS1 DataBar e i codici 2D hanno controlli robusti e passano subito.
  - **ITF letti a metà**: un ITF-14 inclinato può essere letto anche solo in parte (10 cifre su 14). Il decoder scarta la lettura parziale quando nella stessa immagine c'è quella completa; nello scanner un ITF che non è un ITF-14 con cifra di controllo valida richiede cinque letture da due passaggi.
  - **Foto**: se la soglia standard non trova nulla si riprova con la soglia fissa, che regge meglio le foto mosse o sfocate.
- **Fotocamera**: posteriore preferita, con risoluzione ridotta in automatico se il dispositivo non supporta quella richiesta. Su Android sceglie la fotocamera principale invece del grandangolo, quando la riconosce. Usa la messa a fuoco continua. La fotocamera si ferma quando l'app va in background e riparte quando torna in primo piano.
- **Comandi dello scanner** (`src/components/Scanner.tsx`):
  - **Zoom** (0,5× · 1× · 2× · 3×/5×): dove il browser espone lo zoom della fotocamera (Chrome su Android) si usa quello, che può passare da solo all'ultra grandangolo o al teleobiettivo. Dove non c'è (Safari su iPhone) si ingrandisce l'immagine a schermo e il lettore legge solo la parte ingrandita alla risoluzione piena della fotocamera. Lo zoom scelto resta per la sessione.
  - **Scelta della fotocamera**: compare con più di una fotocamera. Con due basta un tocco per passare all'altra, con più obiettivi si sceglie da un elenco. I nomi (Posteriore, Ultra grandangolo, Teleobiettivo, Frontale) si ricavano dal nome che il sistema dà alla fotocamera: iPhone lo indica, Android di solito no (Posteriore 1, 2…). La scelta viene ricordata.
  - **Torcia**: compare quando la fotocamera la dichiara. Su iPhone (iOS 17.4 e successivi) la torcia spesso funziona anche se non viene dichiarata: il pulsante si mostra con la fotocamera posteriore e sparisce se il comando fallisce. Si spegne quando lo scanner si chiude o si cambia fotocamera.
- **Risultato**: subito dopo la prima card c'è la sezione Dettagli, con un'icona vettoriale (lucide) per ogni Application Identifier letto: data, peso, lotto, luogo… (`src/components/aiIcons.ts`).
- **Dati GS1**: la scomposizione negli AI usa la **GS1 Barcode Syntax Engine** (stesso GS1 Barcode Syntax Dictionary della validazione, quindi tutti gli AI ufficiali); se i dati non sono validi si ripiega sul [GS1 Digital Link Toolkit](https://github.com/gs1/GS1DigitalLinkToolkit.js) ufficiale (in `src/vendor/gs1`), così il contenuto si vede comunque. Logica derivata da [interpretGS1scan](https://github.com/gs1/interpretGS1scan), in `src/gs1/interpret.ts`. Legge GTIN, element string con parentesi o FNC1 e URI GS1 Digital Link, anche compressi. Controlla la cifra di controllo, ricava l'organizzazione GS1 che ha assegnato il prefisso e costruisce il Digital Link su `id.gs1.org`.
- **Nomi e valori degli AI**: `src/gs1/aiDictionary.ts` ha tutti gli AI ufficiali (nome italiano e inglese, tipo di valore); `src/gs1/aiFormat.ts` rende leggibili date, misure, importi, paesi, temperature e gli altri formati. Il test `src/gs1/ai.test.ts` confronta il dizionario con l'elenco ufficiale salvato in `src/gs1/gs1-ai-codes.json` (da [ref.gs1.org/ai](https://ref.gs1.org/ai/)): quando GS1 pubblica nuovi AI basta aggiornare quel file e il test indica quali nomi aggiungere.
- **Associazioni obbligatorie tra AI** (GS1 General Specifications, Release 26.0, §4.13.2, tabella 4-5): quelle che dipendono solo dal numero dell'AI le controlla la Syntax Engine; quelle che dipendono dal valore (GTIN con indicatore 9 senza misura, quantità, rotolo o variante su ordinazione; (242) senza GTIN con indicatore 9; dati di peso variabile con GTIN di imballo, indicatori 1–8) sono in `src/gs1/associations.ts`. Un AI obbligatorio mancante è un **avviso**, non un errore: per GS1 può stare in un altro barcode dello stesso articolo. Il risultato chiede all'utente "C'è un altro barcode su questo articolo?": con "Sì, leggilo" i dati si uniscono in un'unica scansione (`combineScans`) e vengono ricontrollati, e il risultato (come il rapporto PDF) mostra tutti i dati letti raggruppati per barcode (`fieldsByBarcode`); con "No, non c'è" la risposta resta con la scansione. Chiavi diverse (es. SSCC e GTIN) possono convivere; lo stesso AI con valori diversi no (se è una chiave, è un altro articolo).
- **Etichette logistiche (più barcode in un'inquadratura)**: il decoder legge fino a 8 barcode per immagine. Se nell'inquadratura c'è un GS1-128, lo scanner raccoglie i barcode visibili (almeno 0,9 s, fino a 0,7 s dopo l'ultimo nuovo, al massimo 3 s), analizzando i fotogrammi alla risoluzione piena della fotocamera e alternando due binarizzazioni (LocalAverage e FixedThreshold), perché i GS1-128 di un'etichetta sono spesso densi; ogni barcode rilevato è evidenziato e numerato. Con EAN, QR Code e gli altri resta la lettura del singolo barcode a 1280 px. I GS1-128 hanno la precedenza; gli altri barcode si aggiungono solo se compatibili (`combineMany` + `canCoexist`, regole della Syntax Engine: per esempio (01) e (02) non stanno sullo stesso articolo). Lo stesso vale per le foto. Nel risultato di un'etichetta c'è sempre "Aggiungi un altro barcode dell'etichetta" (un barcode già letto viene ignorato) e la statistica parte alla chiusura del risultato.
- **Statistiche per articolo**: un solo evento quando l'articolo è chiuso, cioè con i controlli arrivati e senza domanda in sospeso (risposta data, altro barcode letto, risultato chiuso, app in background). Colonne `barcode_count`, `assoc_notices` (codici stabili, es. `missing:3922`) e `assoc_outcome` (`completed`, `declined`, `unanswered`).
- **Categorie GPC**: `src/vendor/gs1/gpc-bricks-it.json` contiene i nomi italiani dei brick GPC (pubblicazione GS1 di maggio 2026, traduzione di GS1 Italy), caricati solo alla prima verifica.
- **Verified by GS1**: `src/gs1/vbg.ts` interroga l'API di GS1 Italy (`https://api.vbg.gs1it.org/v2`, endpoint `gtin`, `gln`, `sscc`, `grai`, …) e mostra se il codice è verificato, solo registrato o non valido, con prodotto, titolare e link del produttore.

## Conformità GS1 e simbolo letto

In cima all'esito una fascia dice se il codice fa parte degli standard GS1 (`gs1Compliance` in `src/components/scan.ts`):

- **Codice Standard GS1**: simbologia GS1 (EAN/UPC, ITF-14, GS1-128, GS1 DataBar, GS1 DataMatrix, QR Code Standard GS1, oppure GS1 Digital Link in un Data Matrix) con dati GS1 validi.
- **Codice GS1 con errori**: simbologia GS1 ma cifra di controllo errata.
- **Dati GS1 in un codice non standard**: dati in formato GS1 in un simbolo non codificato secondo lo standard (es. Data Matrix senza FNC1, Code 128 senza FNC1).
- **Non è un codice GS1**: link qualsiasi o testo.
- **Dati in formato GS1**: inserito a mano, nessun simbolo da verificare.

Il simbolo mostrato è quello realmente scansionato: i codici 2D sono ridisegnati modulo per modulo dalla matrice restituita dal lettore (`src/components/symbol.tsx`, salvata anche in cronologia). Le barre vengono disegnate solo per EAN-13, EAN-8 e UPC-A, la cui codifica è univoca. Per gli altri barcode 1D non si disegna nulla, piuttosto che un simbolo diverso da quello letto.

## Controllo della sintassi GS1

`src/gs1/syntax.ts` usa la libreria ufficiale **GS1 Barcode Syntax Engine** (release 1.4.1, build WebAssembly in `src/vendor/gs1/syntax-engine`) per applicare tutte le regole del GS1 Barcode Syntax Dictionary:

- formato e contenuto di ogni AI (date, cifre di controllo, caratteri ammessi);
- combinazioni di AI vietate (es. 01 con 37) e AI obbligatori (es. 21 richiede 01);
- la sintassi del GS1 Digital Link letto.

Gli errori compaiono nella fascia di conformità, tradotti in italiano, con il dato errato evidenziato.

## Rapporto di verifica (PDF)

Dalla scheda dell'esito si genera un PDF sul dispositivo (`src/report/pdf.ts`, jsPDF). Contiene il simbolo letto, la conformità GS1, i dati codificati, la verifica Verified by GS1 con i 7 dati essenziali, l'esito dei controlli sul link e l'elenco dei controlli eseguiti. Sul telefono si condivide, sul computer si scarica.

## Elenchi di siti malevoli (Google Web Risk)

Il Worker espone `POST /api/linkcheck`, che interroga Google Web Risk (`uris.search`) e tiene l'esito in cache per un'ora. Il controllo si attiva quando è presente il secret `WEB_RISK_API_KEY`:

1. Progetto Google Cloud con fatturazione attiva (Web Risk Lookup API: gratuita fino a 100.000 richieste al mese).
2. Attiva la **Web Risk API** e crea una chiave API limitata a quella API.
3. `npx wrangler secret put WEB_RISK_API_KEY`

Senza chiave l'app funziona, e nel rapporto il controllo risulta "Non attivo".

## Protezione da quishing e phishing

Un GS1 Digital Link può stare su qualsiasi dominio, quindi un QR Code Standard GS1 con un GTIN autentico può comunque puntare a un sito truffa. `src/gs1/linkSafety.ts` valuta ogni link letto e la card "Link nel QR Code Standard GS1" (subito sotto il codice) lo mostra separato dalla verifica del prodotto:

- **Link verificato**: il dominio è `id.gs1.org` oppure è tra i link (di ogni tipo e lingua) o il sito web registrati dal titolare del codice su Verified by GS1. Il link si apre direttamente.
  - Sui servizi che danno un sottodominio a chiunque (es. `marchio.myshopify.com`) conta il sottodominio del titolare, non tutto il servizio.
  - Sulle piattaforme dove le pagine di tutti stanno sotto lo stesso dominio (es. `facebook.com/marchio`, `sites.google.com/view/marchio`) conta la pagina registrata dal titolare e le sue sottopagine.
- **Dominio non riconosciuto**: il pulsante principale apre lo stesso codice tramite il resolver GS1 (`id.gs1.org`); il link originale si apre solo dopo una conferma che mostra il dominio.
- **Link sospetto**: dominio che imita uno registrato (es. `marchi0esempio.it` invece di `marchioesempio.it`; i domini del titolare non si confrontano tra loro), caratteri internazionali (`xn--`), una "@" che nasconde il dominio, oppure un indirizzo IP.
- Vengono segnalati anche i collegamenti in `http` e i link accorciati. I codici che contengono un link qualsiasi, senza dati GS1, passano sempre dalla conferma.

Terminologia: un codice QR con dati GS1 è sempre chiamato "QR Code Standard GS1". Un codice QR senza dati GS1 non viene chiamato così ("Codice con link" / "Codice con testo"), per non attribuirgli una conformità che non ha.

Nessun link si apre automaticamente dopo una scansione.

## Verifica del resolver (GS1 Resolver Test Suite)

La sezione "Verifica un resolver" (menu laterale, oppure la card "Verifica il resolver" nel risultato di un GS1 Digital Link) controlla se il servizio che risponde al link è un resolver conforme allo standard GS1-Conformant resolver. I controlli sono quelli della [GS1 Resolver Test Suite](https://github.com/gs1/GS1DL-resolver-testsuite) (Apache 2.0), con gli stessi nomi e lo stesso ordine.

- **Controlli sul link** (`src/gs1/resolverCheck.ts`, nel browser): indirizzo web, HTTPS, sintassi GS1 Digital Link e validità con il GS1 Digital Link Toolkit (una sola chiave, cifra di controllo). Se il link non è un GS1 Digital Link valido, il resolver non viene interrogato.
- **Controlli sul resolver** (`POST /api/resolvercheck` del Worker, al posto di `tester.php` della suite): TLS, file `/.well-known/gs1resolver` (schema GS1 e CORS), CORS e metodi, risalita ai qualificatori, errori 400 e niente errori con 200, barra finale, intestazione `Link`, parametri della query, linkset (`linkType=linkset`, `Accept: application/linkset+json`, schema, contesto JSON-LD, tipo di contenuto), tipo di link inesistente e, per ogni ancora del linkset, link predefinito, `linkType`, varianti per lingua, formato e contesto, scelta multipla (300) e tipi di link nel vocabolario GS1 (`ref.gs1.org/voc`).
- **Codice**: `worker/resolver.ts` (port dei controlli), `worker/probe.ts` (richieste di rete), `worker/schemas.ts` (i due schemi JSON della suite), `src/components/ResolverCheck.tsx` (interfaccia). Test in `worker/resolver.test.ts` con un resolver simulato, conforme e non conforme.
- **Esito**: "Resolver conforme" (tutti superati), "Resolver quasi conforme" (oltre il 60% dei controlli superati, avvisi esclusi, come nella suite), "Conformità parziale", "Resolver non conforme" (manca il file di descrizione o il linkset) oppure "Link non verificabile". Il filtro "Da sistemare" mostra solo avvisi ed errori; ogni controllo ha i dettagli tecnici (richiesta, risposta, `Location`).
- **Sicurezza del Worker**: solo HTTPS sulla porta standard, nessun indirizzo IP, `localhost` o dominio di rete locale (`.local`, `.internal`, `home.arpa`…), nessuna credenziale nell'indirizzo; le stesse regole valgono per ogni reindirizzamento. Ogni verifica fa al massimo 46 richieste (limite del piano gratuito di Cloudflare: 50), 5 alla volta, 8 secondi ciascuna, leggendo al massimo 256 KB per risposta; oltre i 26 controlli sui link del linkset i successivi risultano "Non eseguito". Le richieste partono con `Origin: https://example.org` e uno User-Agent che dichiara la verifica.

Differenze dalla test suite ufficiale, volute:

- **Versione HTTP**: un Worker non vede la versione HTTP usata, quindi il controllo è sempre un avviso.
- **File di descrizione senza CORS**: la suite lo legge dal browser e, senza l'intestazione `Access-Control-Allow-Origin`, lo dà per assente. Qui il controllo fallisce allo stesso modo, ma il messaggio dice che il file c'è e che manca solo il CORS.
- **Errori della suite corretti** (commenti `Suite:` nel codice): la query viene tolta da `Location` prima del confronto, `Accept` non viene inviato quando la suite lo lascerebbe indefinito, `linkType=all` ha un secondo tentativo, i tipi di link si normalizzano solo nelle chiavi e i link con attributi identici si raggruppano per la scelta multipla.

In fondo alla verifica c'è il collegamento alla [test suite ufficiale](https://ref.gs1.org/test-suites/resolver/) con lo stesso link.

## Statistiche sulle scansioni (Supabase)

Ogni scansione completata (fotocamera, foto o inserimento manuale) invia un evento al Worker (`POST /api/events`), che aggiunge paese e regione dedotti da Cloudflare e lo salva nella tabella `scan_events` del progetto Supabase `bpgdftmvduzahbczxiik` (regione UE, Francoforte).

- **Nessun dato personale**: niente IP né identificativi di dispositivo; dei link si salva solo il dominio.
- **Accesso**: scrive solo il Worker con la chiave segreta (`SUPABASE_SECRET_KEY`); il pubblico non può leggere né scrivere (RLS attiva, nessuna policy).
- **Schema**: `supabase/schema.sql`, da eseguire nel SQL Editor. `supabase/retention.sql` cancella gli eventi più vecchi di 24 mesi.
- **Viste**: `barometro_2d`, `benchmark_categoria`, `qualita_errori`, `allerte_brand`, `prefissi_non_assegnati`. Quelle destinate a uscire mostrano solo gruppi con almeno 10 letture.
- **Codice**: `src/analytics/events.ts` (lato app) e `events()` in `worker/index.ts`.

## Token API Verified by GS1

L'API non abilita il CORS, quindi il browser non può chiamarla direttamente. Il browser chiama `/api/vbg/...` e il proxy di Vite (`vite.config.ts`) inoltra a `https://api.vbg.gs1it.org/v2/...` aggiungendo `Authorization: Token …` lato server.

```sh
cp .env.example .env.local   # poi inserisci VBG_API_TOKEN
```

- Il token sta in `.env.local` (escluso da git) senza prefisso `VITE_`, quindi **non finisce nel bundle** né nelle richieste del browser.
- In sviluppo (`npm run dev`, `npm run preview`) il proxy è quello di Vite.
- L'app è pubblicata solo su **GitHub Pages**: https://marcoruberto-gs1it.github.io/gs1-italy-vbg-app/ . Il Worker Cloudflare (https://gs1-vbg-scan.marco-ruberto.workers.dev) espone solo le API e reindirizza ogni altra richiesta all'app su Pages.

## Pubblicazione su GitHub Pages

A ogni push su `main` il workflow `.github/workflows/pages.yml` compila l'app e la pubblica su https://marcoruberto-gs1it.github.io/gs1-italy-vbg-app/.

- `BASE_PATH` imposta il percorso `/gs1-italy-vbg-app/`.
- `VITE_VBG_BASE` punta il frontend al proxy del Cloudflare Worker, perché Pages serve solo file statici.
- Il Worker accetta chiamate da altri domini solo da `https://marcoruberto-gs1it.github.io` (`ALLOWED_ORIGINS` in `worker/guards.ts`). Se cambia il dominio, aggiornalo lì e ripubblica il Worker.

## Worker Cloudflare (API)

`worker/index.ts` espone solo le API (`/api/vbg/<chiave>/`, `/api/linkcheck`, `/api/resolvercheck`, `/api/events`); l'app è su GitHub Pages. Aggiunge il token, che è un secret di Cloudflare, e accetta un solo codice per richiesta, solo in POST e solo sugli endpoint di lettura dell'app. La configurazione è in `wrangler.jsonc`; i controlli sulle richieste sono in `worker/guards.ts` (con i test).

- **Origine**: solo l'app su GitHub Pages (`ALLOWED_ORIGINS` in `worker/guards.ts`); le richieste devono essere JSON, quindi un altro sito non può inviarle senza il controllo CORS del browser.
- **Limiti per IP** (per gli IPv6 conta la rete /64): verifiche VbG 30/min, controllo dei link 30/min, verifiche del resolver 6/min (`RESOLVER_LIMITER`), statistiche 60/min, ognuno con un contatore separato.
- **Corpo della richiesta**: al massimo 8 KB; la chiave GS1 deve rispettare il set di caratteri GS1 (massimo 90 caratteri).
- **Dati personali**: per i GSRN (8017, 8018), che identificano persone, la chiave non viene salvata nelle statistiche.

```sh
npx wrangler login                        # una volta
npx wrangler secret put VBG_API_TOKEN     # una volta, o per sostituire il token
npm run deploy                            # pubblica il Worker (solo API)
npm run worker:dev                        # prova locale del Worker (secret in .dev.vars, escluso da git)
```

In sviluppo il proxy di Vite inoltra `/api/linkcheck` e `/api/resolvercheck` al Worker pubblicato; con `WORKER_URL=http://localhost:8787` in `.env.local` li inoltra al Worker locale.

## Licenze

Il codice GS1 incluso è distribuito con licenza Apache 2.0 (`src/vendor/gs1/LICENSE`).
