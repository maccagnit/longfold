<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/longfold-dark.svg">
    <img alt="Longfold" src="./assets/longfold.svg" width="370">
  </picture>
</h1>

<p align="center"><strong>Fold the context. Keep the thread.</strong></p>
<p align="center">Compattazione locale del contesto per agenti AI.</p>
<p align="center"><a href="README.md">English</a></p>

**Longfold per [Pi](https://github.com/earendil-works/pi)** permette di proseguire sessioni di programmazione molto lunghe. Nella modalità predefinita `fast` crea un checkpoint compatto a partire dai messaggi originali senza chiedere a un LLM di generare un riassunto. La cronologia completa resta nel file di sessione di Pi. L’agente può cercarla per testo o recuperare una voce precisa tramite ID.

Il pacchetto `pi-longfold` comprende due estensioni indipendenti.

- **Compattazione del contesto** (`index.ts`). Conserva richieste, vincoli e passaggi selezionati da messaggi e risultati degli strumenti. Le richieste molto lunghe diventano estratti contrassegnati. La selezione avviene in locale, salvo quando attivi esplicitamente [TypeSafe Jev](https://docs.typesafe.ai/introduction/quickstart), un servizio facoltativo che riceve al massimo una richiesta per compattazione.
- **Protezioni per gli strumenti** (`loop-guard.ts`). Bloccano la quarta chiamata identica dopo tre errori identici e offrono `/loop-recover`. Puoi anche filtrare i vecchi blocchi `thinking` per modelli specifici.

**Novità della 0.4.2** — Jev è disattivato per impostazione predefinita, anche se è già presente una chiave. Vedi [configurazione](#configurazione) e [istruzioni di aggiornamento](#aggiornare-uninstallazione-esistente).

Se chiedi insieme il valore originale e quello attuale, [`longfold_recall`](#ricerca-nella-cronologia) può mostrare già sulla prima pagina il primo e l’ultimo risultato. Esclude la domanda in corso e mantiene ricercabili quelle precedenti.

I checkpoint conservano anche gli [aggiornamenti di un massimo di otto attività](#aggiornamenti-delle-attività), incluse quelle completate, bloccate e riaperte. Vedi [benchmark su 40 compattazioni](bench/memory/README.md) e [registro delle modifiche](CHANGELOG.md).

## Installazione

Richiede Node ≥ 22.19. La versione 0.4.2 è stata verificata con Pi 1.12.0 su macOS.

```sh
pi install git:github.com/maccagnit/longfold
```

Per usare direttamente una copia locale esegui `pi install ./longfold`. Per una sola esecuzione senza modificare le impostazioni usa `pi -e git:github.com/maccagnit/longfold`.

Dopo l'installazione entrambe le estensioni sono attive. Si attivano/disattivano singolarmente con `pi config` (selezione + Spazio); nelle sessioni aperte serve `/reload`.

**Un solo compattatore.** Disabilitare gli altri (ad esempio `pi-native.js` di `billion-context`) prima di attivare `index.ts`. L'estensione si disattiva se vede i tool `compress`/`decompress`/`acp_status`, ma non riconosce ogni possibile compattatore.

### Aggiornare un’installazione esistente

Mantieni attiva una sola copia di Longfold. Disabilita il pacchetto precedente prima di attivare il nuovo. I vecchi tag Git conservano i comandi originali.

- Rinomina il file delle impostazioni dell’estensione in `longfold.json` nella cartella agent di Pi. Sostituisci il nome del vecchio strumento con `longfold_recall` negli elenchi degli strumenti consentiti, nei prompt e nelle eventuali regole di `staticReadTools`, `permanentErrors` e `parameterGuard`. Il vecchio file e gli alias dei comandi non vengono più usati.
- Puoi lasciare la chiave TypeSafe dov’è. Per continuare a usare Jev dopo l’aggiornamento aggiungi `"jevEnabled": true` a `longfold.json`. La sola presenza della chiave non attiva più il servizio.
- Esegui `/reload` e poi `/longfold status`. Controlla il numero di regole attive, `jevEnabled` e `selectorKey` prima di continuare.
- I nuovi checkpoint usano `longfold/v1`. Le sessioni esistenti restano intatte. Il testo di un vecchio checkpoint viene trattato come riepilogo precedente, quindi può essere necessario ricostruire lo stato strutturato delle attività. Usa `longfold_recall` per cercare i messaggi originali o leggerli tramite ID, anche se un vecchio checkpoint suggerisce un altro strumento.
- Se un checkpoint identifica il vecchio strumento, la ricerca esclude le sue chiamate e risposte. Puoi comunque leggerle per ID. Senza un checkpoint che le identifichi, anche queste copie possono comparire nei risultati.

Per una copia Git esistente aggiorna il remote con `git remote set-url origin https://github.com/maccagnit/longfold.git`.

## Configurazione

Tutto è facoltativo. Senza configurazione il compattatore lavora in modalità locale e la protezione non filtra alcun modello.

### Selezione facoltativa con TypeSafe Jev

Per attivare Jev imposta `"jevEnabled": true` in `longfold.json`. Per la selezione locale ometti il flag o impostalo su `false`. Esegui `/reload` dopo ogni modifica. Il flag vale sia in modalità fast sia in modalità summary. In modalità summary il riepilogo viene comunque richiesto al modello attivo. `/longfold init` rimane sempre locale.

Quando è attivo, Jev può ricevere la richiesta corrente abbreviata e fino a otto estratti per compattazione. Il mascheramento dei dati sensibili è parziale. Longfold cerca la chiave nel seguente ordine.

1. La variabile d’ambiente `TYPESAFE_API_KEY` del processo Pi.
2. Il file `~/.config/jev/typesafe.key` o quello indicato in `typesafeApiKeyFile`. Longfold ignora gli spazi iniziali e finali.

Il file funziona anche quando Pi viene avviato da un programma che non eredita le variabili d’ambiente della shell. Mantieni il file privato.

```sh
mkdir -p ~/.config/jev && (umask 077 && printf '%s' 'LA_TUA_CHIAVE' > ~/.config/jev/typesafe.key)
```

`/longfold status` mostra il valore attuale di `jevEnabled`. Con Jev disattivato, `selectorKey` vale `disabled`. Longfold non cerca la chiave e non invia richieste a Jev. Con Jev attivato, `selectorKey` può valere `env`, `file`, `none`, `file_empty` o `file_unreadable`. In assenza di una chiave utilizzabile la selezione rimane locale.

`last.selector` descrive l’ultimo checkpoint e può differire dalla configurazione attuale. I checkpoint ordinari registrano `disabled`, `missing_key`, `no_candidates`, `ok`, `timeout`, `unavailable` o `input_budget` in `details.metrics.selector`.

### File di configurazione

Percorso: `<cartella agent di Pi>/longfold.json`, di norma `~/.pi/agent/longfold.json` (`PI_CODING_AGENT_DIR` lo sposta). Viene letto al caricamento dell'estensione: dopo una modifica usare `/reload`.

```json
{
  "jevEnabled": false,
  "stripThinkingModels": ["my-llama-cpp/qwen*"]
}
```

| Chiave | Default | Significato |
|---|---|---|
| `jevEnabled` | `false` | Imposta `true` per consentire la selezione tramite Jev. Valori di altro tipo, inclusa la stringa `"true"`, lasciano Jev disattivato e generano un avviso di configurazione. |
| `typesafeApiKeyFile` | `~/.config/jev/typesafe.key` | File usato solo se Jev è attivo e `TYPESAFE_API_KEY` non è impostata. `~` viene espanso. |
| `stripThinkingModels` | `[]` | Pattern `provider/model-id` (jolly `*`). Per questi modelli la protezione esclude i `thinking` precedenti dalla richiesta, senza modificare la sessione salvata. Ha aiutato un Qwen locale a uscire da un ciclo di 112 chiamate ([docs/INCIDENT-2026-10-04.md](docs/INCIDENT-2026-10-04.md)). |

Un file malformato non impedisce l'avvio di Pi: si usano i default e `/longfold status` riporta `configError`.

### Protezioni facoltative per gli strumenti

La protezione di base continua a fermare la quarta chiamata identica dopo tre errori uguali. Le tre opzioni in `longfold.json` sono disattivate per impostazione predefinita. L’esempio usa le opzioni introdotte nella **versione 0.3.4**. Sostituisci i nomi di esempio con quelli esatti mostrati da Pi.

```json
{
  "guardModels": ["local/first", "remote/second"],
  "staticReadTools": ["read_snapshot", "mcp", "longfold_recall"],
  "permanentErrors": [
    { "tool": "mcp", "mcpError": "tool_not_found", "maxFailures": 2 },
    { "tool": "preview_patch", "message": "Snapshot expired", "scope": ["snapshotId"], "maxFailures": 2 }
  ],
  "parameterGuard": [
    { "tool": "mcp", "field": "tool" },
    { "tool": "mcp", "mcpTool": "lookup", "field": "reference" },
    { "tool": "search_mail", "field": "subject" }
  ]
}
```

- `staticReadTools` ferma la quarta lettura identica dopo tre risultati positivi consecutivi e uguali. Usala solo per dati immutabili. Escludi i controlli di stato e i file che possono cambiare.
- `permanentErrors` conta gli errori con lo stesso testo esatto, lo stesso strumento e gli stessi valori dei campi di primo livello indicati in `scope`, anche se cambiano altri parametri. Il limite va da 1 a 3 errori e il valore predefinito è 2. Un successo dello stesso strumento azzera il conteggio.
- `parameterGuard` blocca un campo previsto su una sola riga se termina con `</parameter>` o `</parameter` su una riga separata. Il modello può correggersi una volta. Il secondo tentativo errato conclude il turno. La protezione lascia intatto il valore ricevuto.

`guardModels` seleziona le coppie esatte `provider/id-modello` per queste tre protezioni a ogni chiamata. Se la chiave manca, le regole configurate valgono per tutti i modelli. Una lista vuota le spegne. La protezione di base e `stripThinkingModels` restano indipendenti.

Con **pi-mcp-adapter**, `mcp` gestisce operazioni diverse. Sono considerate statiche solo le richieste riuscite di tipo `describe` e `instructions`. Le esecuzioni, le ricerche e i controlli di stato possono ripetersi. Per `longfold_recall` conta solo la lettura di un messaggio tramite ID. Prima di tornare alla 0.3.3 rimuovi `mcp` da `staticReadTools`, perché la vecchia versione tratta l’intero gateway come un singolo strumento.

La regola `mcpError` riconosce i codici `tool_not_found`, `server_not_found` e `server_disabled` nei risultati strutturati dell’adattatore. Tiene conto dell’operazione, del nome richiesto e del server. Correggendo il nome o cambiando server si può riprovare. Con `mcpTool` puoi verificare un singolo campo di `args` dello strumento indicato, sia come oggetto sia come stringa JSON. I contenuti liberi e le chiamate annidate restano invariati.

Le regole valgono nel turno corrente. Dopo una modifica al file esegui `/reload`. La sezione `guards` di `/longfold status` indica se il modello è incluso e quante regole sono configurate.

### Impostazioni di compattazione di Pi

La compattazione ordinaria mantiene soglia e confine di Pi: compatta oltre `contextWindow − compaction.reserveTokens` (default 16.384) e conserva gli ultimi `compaction.keepRecentTokens` (default 20.000). Con una finestra da 98.304 token compatta a circa 82k e riparte da circa 25–35k (prompt di sistema, tool, checkpoint e coda recente). Per finestre più piccole ridurre `keepRecentTokens` in `settings.json` (per esempio 8000 con 64k).

## Comandi e tool

```text
/longfold status       versione, modalità, flag Jev, origine della chiave, conflitti, metriche dell'ultimo checkpoint
/longfold fast         default: checkpoint estrattivo, nessuna chiamata generativa
/longfold summary      aggiunge una chiamata limitata di riepilogo al modello attivo (se fallisce torna a fast)
/longfold off          restituisce la compattazione a Pi in questo processo (on la riattiva)
/longfold init         recupero straordinario di una sessione già troppo grande (vedi sotto)
/compact               comando normale di Pi; usa il checkpoint di Longfold quando attivo
/loop-recover          riprende da prima di un ciclo di errori ripetuti, in una copia conservata
```

### Ricerca nella cronologia

`longfold_recall` accetta `query` (ricerca senza distinzione tra maiuscole e minuscole, 6 risultati per pagina) oppure `id` (l'elemento originale in pagine da 4.000 caratteri). Per continuare passa `nextOffset` come `offset`. Lavora sul ramo corrente, anche dopo la riapertura della sessione.

La ricerca usa la domanda in corso per scegliere l’ordine e la esclude dai risultati per argomento. Puoi leggerla subito per ID o cercarla per testo a turno concluso. Le domande precedenti restano ricercabili anche se hanno lo stesso testo.

- **Stato attuale.** Quando riconosce una richiesta sullo stato attuale, la ricerca parte dal risultato più recente. Per le domande storiche, ambigue o senza indicazioni temporali parte dal più vecchio.
- **Valore originale e attuale.** Se chiedi “Qual era il limite iniziale del servizio e qual è quello attuale?”, cerca `limite del servizio`. Oltre i sei risultati, la prima pagina mostra anche l’ultima corrispondenza in `latestMatch`. Se parti dal più recente, mostra la prima in `earliestMatch`. L’estratto include ID e ruolo della fonte. Può trattarsi di una domanda o di un’affermazione superata, quindi verifica la fonte prima di considerarla una decisione.
- **Pagine.** Imposta `order: "newest"` oppure `order: "oldest"` per scegliere l’ordine. Mantieni invariati la ricerca e l’ordine tra le pagine. L’estratto aggiuntivo lascia invariati `matches`, `total` e `nextOffset`. Il messaggio compare anche nella pagina prevista. Se arrivano nuove corrispondenze, riparti da 0.

Una frase esatta può apparire insieme a messaggi dell'utente che contengono tutte le parole su una riga di massimo 300 caratteri. Ad esempio, “registro fatture” trova anche “fatture del registro”. Nei risultati misti (`match: "mixed"`) ogni voce indica `phrase` o `all_terms`. In assenza della frase esatta la ricerca per termini resta estesa anche agli altri ruoli. Servono almeno due termini distinti di almeno due caratteri.

Se i risultati misti occupano più pagine, la prima include `firstPhraseId` e `lastRelatedId`. Permettono di leggere direttamente la prima occorrenza esatta e l'ultimo messaggio dell’utente trovato per termini. Prima di affidarti a una decisione passata, controlla il contenuto, il ruolo e i risultati successivi.

## Come funziona una compattazione

1. L'hook `session_before_compact` di Pi fornisce i messaggi da sostituire e il confine. Il confine lo sceglie Pi, quindi le chiamate ai tool restano insieme ai loro risultati.
2. Le richieste dell'utente restano testuali, dalla più vecchia alla più recente, fino a 6.000 token stimati. Oltre questo limite hanno priorità le righe marcate, come NOTA, CORREZIONE e VINCOLO, a partire dalle più recenti. Fino a 600 token dello spazio residuo possono andare a brevi aggiornamenti sugli stessi argomenti. Le richieste più recenti ricevono quindi le prime e ultime righe o il testo completo. Ogni estratto riporta l'ID dell'originale. Le richieste omesse restano recuperabili con `longfold_recall`. Questo passaggio è locale anche con Jev attivo.
3. Il compattatore sceglie localmente fino a 8 estratti candidati (righe complete, ≤ 800 caratteri) tra materiale recente, corrispondenze con la richiesta corrente, aggiornamenti delle attività, errori e decisioni.
4. Se attivato esplicitamente e con una chiave disponibile, Jev classifica ogni candidato come KEEP / SUMMARIZE / ARCHIVE / UNCERTAIN. ARCHIVE si applica solo con probabilità ≥ 0,9. Vengono inviati solo la richiesta corrente abbreviata e gli estratti candidati, dopo una redazione di credenziali comuni (chiavi PEM, bearer/basic, assegnazioni `key/token/password/secret` anche in JSON, `sk-`/`ts_`, chiavi AWS, GitHub, Slack, Google, JWT, credenziali negli URL). Non è una garanzia DLP.
5. Il checkpoint punta a 2.400 token stimati (byte UTF-8 / 3, circa il 25% sopra i token reali per il codice). In modalità estrattiva può usare fino a 600 token in più per le segnalazioni correnti delle attività. Una regola separata permette di conservare intere le richieste dell'utente o un riepilogo precedente (al massimo circa 7,7k nel test di stress). I due margini non si sommano. Ogni checkpoint deve liberare ≥ 512 token e ≥ 30% del tratto sostituito.
6. Se non si può costruire un checkpoint valido (per esempio troppo poco da recuperare) o l'estensione fallisce, nella stessa richiesta parte la compattazione nativa di Pi. Solo un'interruzione dell'utente annulla. Ogni passaggio al nativo viene salvato nella sessione come voce `longfold-fallback` (non inviata al modello) con il motivo, perché in `pi -p` le notifiche non sono visibili.

### Come vengono scelti gli aggiornamenti

Per le richieste fino a 150 token stimati che rischiano di uscire dal checkpoint, il compattatore cerca due parole significative vicine, anche in ordine inverso, già presenti in una riga marcata. Può mancare al massimo una parola significativa della riga precedente. Le righe con un punto interrogativo vengono ignorate. Fino a due richieste successive per coppia di parole possono ricevere priorità. L'ordine cronologico resta invariato.

La somiglianza del testo è un indizio. Può sfuggire una parafrasi o essere selezionata un'istruzione simile con un significato diverso. La regola non dichiara superata una decisione. Se le righe marcate occupano tutto lo spazio, una modifica può ancora uscire dal checkpoint. Per gli aggiornamenti importanti conviene usare un marcatore esplicito.

### Aggiornamenti delle attività

Una breve frase dell'utente come «Il report vendite è in attesa», «OPS-42: bloccato» o «Riapri il report vendite» può introdurre un'attività. Il compattatore segue fino a otto argomenti nel tratto corrente e nel checkpoint compatibile precedente. Conserva testo, ruolo e ID originali. Una dichiarazione dell'assistente da sola non cambia lo stato.

Uno strumento può aggiornare un argomento già noto quando il testo e l'esito della chiamata concordano. Il compattatore esclude le letture e le ricerche più comuni e i risultati di `longfold_recall`. Per un gateway MCP verifica l'operazione nella chiamata corrispondente. Una patch completata può riguardare solo una parte del lavoro.

Se un messaggio breve cita un unico argomento noto senza chiarire cosa è cambiato, il checkpoint può mostrare sia la segnalazione precedente sia l'ultima menzione. L'ID indicato permette di verificare la fonte con `longfold_recall`. Le etichette descrivono l'ultima corrispondenza riconosciuta. Lo stato effettivo del progetto va verificato.

La regola diretta considera una riga di massimo 240 caratteri. Anche una richiesta più lunga può essere associata a una segnalazione esistente se nella frase iniziale indica l'attività e uno stato o una riapertura. Una domanda che chiede di riaprire un'attività conta solo come messaggio collegato. Per ricevere questa priorità, la richiesta completa deve rientrare in 600 token stimati e il risultato dello strumento in 150. Log lunghi, pronomi e parafrasi possono sfuggire.

Gli aggiornamenti dell'utente condividono i 600 token riservati alle modifiche di richieste marcate, che hanno precedenza. Gli otto candidati includono i tre estratti più recenti e, quando più segnalazioni competono per lo spazio, una corrispondenza con l'obiettivo corrente se disponibile. Per quel posto, a parità di punteggio tra risultati degli strumenti, prevale la fonte identificabile più recente. Dopo una modifica esplicita, il risultato precedente perde priorità salvo che sia recente o pertinente all'obiettivo.

Il checkpoint estrattivo può includere fino a quattro segnalazioni correnti oltre agli otto candidati. Queste aggiunte restano locali. Non ampliano la richiesta al selettore o il prompt del riepilogo e non ripristinano risultati classificati ARCHIVE.

Il compattatore conserva prima tutto ciò che entra nel budget ordinario. Poi riprova a inserire le segnalazioni correnti rimaste fuori e, a seguire, gli altri estratti selezionati a cui hanno sottratto spazio. Solo le segnalazioni correnti e le loro etichette possono usare il margine condiviso di 600 token oltre i 2.400. Il compattatore usa solo lo spazio necessario e rinuncia al margine quando il testo protetto richiede già un budget maggiore. Se una segnalazione esce dal checkpoint, può perdersi anche il collegamento a un aggiornamento successivo dello strumento. I tagli piccoli possono omettere le etichette.

### `/longfold init`

Recupero straordinario per una sessione già troppo grande. Due passaggi locali, senza chiamate API, costruiscono un checkpoint di frammenti puntando al 45% della finestra. Il risultato viene scritto in una **copia** della sessione, su cui Pi si sposta; l'originale resta in `/resume`. Richiede una sessione salvata, un agente inattivo e un modello con finestra nota. Usa la funzione interna `prepareCompaction` di Pi (`dist/core/compaction/compaction.js`), che non è API pubblica: una versione futura di Pi potrebbe rompere `init` senza toccare la compattazione ordinaria.

## Limiti noti

- Un checkpoint estrattivo perde contesto attivo. Gli originali sono recuperabili, ma il modello deve richiederli.
- Dettagli non marcati di vecchie richieste possono uscire dal checkpoint quando si raggiunge il limite di 6.000 token; restano recuperabili con `longfold_recall`.
- La modalità `summary` non ha mai prodotto un riepilogo accettato da un Qwen locale entro 20 s. Conviene `fast`, salvo modelli veloci.
- Eliminare il file di sessione elimina gli originali recuperabili. Nelle sessioni `--no-session` restano solo in memoria.
- L'ultima verifica su Windows riguarda la versione 0.3.4 con Pi 1.5.2. Linux resta da verificare.

## Sviluppo

```sh
npm test
node --test bench/memory/memory.test.mjs
PI_PACKAGE_DIR="$(npm root -g)/@earendil-works/pi-coding-agent" npm run test:integration
TYPESAFE_API_KEY=... npm run test:live     # solo dati sintetici, inviati a TypeSafe
```

I test usano una cartella agent di Pi temporanea, mai la configurazione o il file chiave reali. Benchmark su sessione lunga: [bench/README.md](bench/README.md). Storico delle misure: [docs/VALIDATION.md](docs/VALIDATION.md), [docs/REVIEW-2026-10-29.md](docs/REVIEW-2026-10-29.md).

## Licenza

MIT, vedi [LICENSE](LICENSE).
