# Pi Jev Compact

Pacchetto [Pi](https://github.com/earendil-works/pi) con due estensioni indipendenti:

- **`index.ts`, il compattatore Jev.** Al posto del riepilogo generato da Pi crea un checkpoint estrattivo e limitato. Le richieste dell'utente restano testuali, oppure diventano estratti etichettati se sono molto grandi. Conserva evidenze esatte selezionate e, facoltativamente, usa l'API [TypeSafe Jev](https://docs.typesafe.ai/introduction/quickstart) per decidere cosa tenere. La cronologia completa resta nel file di sessione di Pi; il modello può recuperarla con il tool `jev_recall`.
- **`loop-guard.ts`, la protezione dai fallimenti ripetuti.** Blocca la 4ª chiamata identica dopo tre errori identici e offre `/loop-recover`. Facoltativamente rimuove dalla cronologia reinviata i vecchi blocchi `thinking` per i modelli indicati.

La modalità predefinita non fa chiamate generative: al massimo una richiesta Jev per compattazione, nessuna senza chiave. Versione inglese (di riferimento): [README.md](README.md).

## Installazione

Richiede Node ≥ 22.19. Le versioni 0.3.x sono verificate su Pi 1.4.0; le versioni precedenti su 0.87.1 e 1.0.2.

```sh
pi install git:github.com/maccagnit/pi-jev-compact        # oppure: pi install https://github.com/maccagnit/pi-jev-compact
pi install git:github.com/maccagnit/pi-jev-compact@v0.3.0 # fissato a un tag
pi install ./pi-jev-compact                             # da una copia locale (non viene copiata)
```

Dopo l'installazione entrambe le estensioni sono attive. Si attivano/disattivano singolarmente con `pi config` (selezione + Spazio); nelle sessioni aperte serve `/reload`.

**Un solo compattatore.** Disabilitare gli altri (ad esempio `pi-native.js` di `billion-context`) prima di attivare `index.ts`. L'estensione si disattiva se vede i tool `compress`/`decompress`/`acp_status`, ma non riconosce ogni possibile compattatore.

## Configurazione

Tutto è facoltativo. Senza configurazione il compattatore lavora in modalità locale e la protezione non filtra alcun modello.

### Chiave TypeSafe Jev

A ogni compattazione la chiave viene cercata in quest'ordine:

1. variabile d'ambiente `TYPESAFE_API_KEY` del processo Pi;
2. un file con la chiave: per default `~/.config/jev/typesafe.key`, oppure il percorso in `typesafeApiKeyFile` (contenuto = chiave; gli spazi esterni vengono ignorati).

Il file è la scelta più affidabile: funziona nel TUI, con `pi -p` e quando Pi viene avviato da un altro programma che non eredita l'ambiente della shell. Su un nuovo computer basta creare il file predefinito. Tenerlo privato:

```sh
mkdir -p ~/.config/jev && (umask 077 && printf '%s' 'LA_TUA_CHIAVE' > ~/.config/jev/typesafe.key)
```

`/jev-compact status` mostra l'origine della chiave (`jevKey`: `env`, `file`, `none`, `file_empty`, `file_unreadable`). Ogni checkpoint registra l'esito in `details.metrics.jev`: `ok`, `missing_key`, `timeout`, `unavailable` o `input_budget`. Senza chiave tutti gli estratti selezionati vengono conservati (modalità locale).

### File di configurazione

Percorso: `<cartella agent di Pi>/pi-jev-compact.json`, di norma `~/.pi/agent/pi-jev-compact.json` (`PI_CODING_AGENT_DIR` lo sposta). Viene letto al caricamento dell'estensione: dopo una modifica usare `/reload`.

```json
{
  "typesafeApiKeyFile": "~/secrets/typesafe.key",
  "stripThinkingModels": ["my-llama-cpp/qwen*"]
}
```

| Chiave | Default | Significato |
|---|---|---|
| `typesafeApiKeyFile` | `~/.config/jev/typesafe.key` | File con la chiave TypeSafe, usato se `TYPESAFE_API_KEY` non è impostata. `~` viene espanso. Se il file predefinito manca si usa la modalità locale. |
| `stripThinkingModels` | `[]` | Pattern `provider/model-id` (jolly `*`). Per questi modelli la protezione esclude i `thinking` precedenti dalla richiesta, senza modificare la sessione salvata. Ha aiutato un Qwen locale a uscire da un ciclo di 112 chiamate ([docs/INCIDENT-2026-10-04.md](docs/INCIDENT-2026-10-04.md)). |

Un file malformato non impedisce l'avvio di Pi: si usano i default e `/jev-compact status` riporta `configError`.

### Protezioni facoltative per gli strumenti

La protezione di base continua a fermare la quarta chiamata identica dopo tre errori uguali. Le tre opzioni in `pi-jev-compact.json` sono disattivate per impostazione predefinita. L’esempio richiede **la versione 0.3.4 o successiva**. Sostituisci i nomi di esempio con quelli esatti mostrati da Pi.

```json
{
  "guardModels": ["local/first", "remote/second"],
  "staticReadTools": ["read_snapshot", "mcp", "jev_recall"],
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

Con **pi-mcp-adapter**, `mcp` gestisce operazioni diverse. Sono considerate statiche solo le richieste riuscite di tipo `describe` e `instructions`. Le esecuzioni, le ricerche e i controlli di stato possono ripetersi. Per `jev_recall` conta solo la lettura di un messaggio tramite ID. Prima di tornare alla 0.3.3 rimuovi `mcp` da `staticReadTools`, perché la vecchia versione tratta l’intero gateway come un singolo strumento.

La regola `mcpError` riconosce i codici `tool_not_found`, `server_not_found` e `server_disabled` nei risultati strutturati dell’adattatore. Tiene conto dell’operazione, del nome richiesto e del server. Correggendo il nome o cambiando server si può riprovare. Con `mcpTool` puoi verificare un singolo campo di `args` dello strumento indicato, sia come oggetto sia come stringa JSON. I contenuti liberi e le chiamate annidate restano invariati.

Le regole valgono nel turno corrente. Dopo una modifica al file esegui `/reload`. La sezione `guards` di `/jev-compact status` indica se il modello è incluso e quante regole sono configurate.

### Impostazioni di compattazione di Pi

La compattazione ordinaria mantiene soglia e confine di Pi: compatta oltre `contextWindow − compaction.reserveTokens` (default 16.384) e conserva gli ultimi `compaction.keepRecentTokens` (default 20.000). Con una finestra da 98.304 token compatta a circa 82k e riparte da circa 25–35k (prompt di sistema, tool, checkpoint e coda recente). Per finestre più piccole ridurre `keepRecentTokens` in `settings.json` (per esempio 8000 con 64k).

## Comandi e tool

```text
/jev-compact status    versione, modalità, origine della chiave, conflitti, metriche dell'ultimo checkpoint
/jev-compact fast      default: checkpoint estrattivo, nessuna chiamata generativa
/jev-compact summary   aggiunge una chiamata limitata di riepilogo al modello attivo (se fallisce torna a fast)
/jev-compact off       restituisce la compattazione a Pi in questo processo (on la riattiva)
/jev-compact init      recupero straordinario di una sessione già troppo grande (vedi sotto)
/compact               comando normale di Pi; usa il checkpoint Jev quando attivo
/loop-recover          riprende da prima di un ciclo di errori ripetuti, in una copia conservata
```

`jev_recall` accetta `query` (ricerca senza distinzione tra maiuscole e minuscole, 6 risultati per pagina) oppure `id` (l'elemento originale in pagine da 4.000 caratteri). Per continuare passa `nextOffset` come `offset`. Lavora sul ramo corrente, anche dopo la riapertura della sessione.

I risultati seguono l'ordine del ramo, dal più vecchio al più recente. Una frase esatta può apparire insieme a messaggi dell'utente che contengono tutte le parole su una riga di massimo 300 caratteri. Ad esempio, “registro fatture” trova anche “fatture del registro”. Nei risultati misti (`match: "mixed"`) ogni voce indica `phrase` o `all_terms`. In assenza della frase esatta la ricerca per termini resta estesa anche agli altri ruoli. Servono almeno due termini distinti di almeno due caratteri.

Se i risultati misti occupano più pagine, la prima include `firstPhraseId` e `lastRelatedId`. Permettono di leggere direttamente la prima occorrenza esatta e l'ultimo messaggio dell’utente trovato per termini. Prima di affidarti a una decisione passata, controlla il contenuto, il ruolo e i risultati successivi.

## Come funziona una compattazione

1. L'hook `session_before_compact` di Pi fornisce i messaggi da sostituire e il confine. Il confine lo sceglie Pi, quindi le chiamate ai tool restano insieme ai loro risultati.
2. Le richieste dell'utente restano testuali, dalla più vecchia alla più recente, fino a 6.000 token stimati. Oltre questo limite hanno priorità le righe marcate, come NOTA, CORREZIONE e VINCOLO, a partire dalle più recenti. Fino a 600 token dello spazio residuo possono andare a brevi aggiornamenti sugli stessi argomenti. Le richieste più recenti ricevono quindi le prime e ultime righe o il testo completo. Ogni estratto riporta l'ID dell'originale. Le richieste omesse restano recuperabili con `jev_recall`. Questo passaggio è locale anche con la chiave Jev.
3. Fino a 8 estratti di evidenza (righe complete, ≤ 800 caratteri) vengono scelti localmente: materiale recente, corrispondenze con la richiesta corrente, errori e decisioni.
4. Con la chiave, Jev classifica ogni estratto come KEEP / SUMMARIZE / ARCHIVE / UNCERTAIN. ARCHIVE si applica solo con probabilità ≥ 0,9. Vengono inviati solo la richiesta corrente abbreviata e gli estratti, dopo una redazione di credenziali comuni (chiavi PEM, bearer/basic, assegnazioni `key/token/password/secret` anche in JSON, `sk-`/`ts_`, chiavi AWS, GitHub, Slack, Google, JWT, credenziali negli URL). Non è una garanzia DLP.
5. Il checkpoint punta a 2.400 token stimati (byte UTF-8 / 3, circa il 25% sopra i token reali per il codice). Può crescere per conservare intere le richieste dell'utente o un riepilogo precedente (al massimo circa 7,7k nel test di stress), ma deve sempre liberare ≥ 512 token e ≥ 30% del tratto sostituito.
6. Se non si può costruire un checkpoint valido (per esempio troppo poco da recuperare) o l'estensione fallisce, nella stessa richiesta parte la compattazione nativa di Pi. Solo un'interruzione dell'utente annulla. Ogni passaggio al nativo viene salvato nella sessione come voce `pi-jev-compact-fallback` (non inviata al modello) con il motivo, perché in `pi -p` le notifiche non sono visibili.

### Come vengono scelti gli aggiornamenti

Per le richieste fino a 150 token stimati che rischiano di uscire dal checkpoint, il compattatore cerca due parole significative vicine, anche in ordine inverso, già presenti in una riga marcata. Può mancare al massimo una parola significativa della riga precedente. Le righe con un punto interrogativo vengono ignorate. Fino a due richieste successive per coppia di parole possono ricevere priorità. L'ordine cronologico resta invariato.

La somiglianza del testo è un indizio. Può sfuggire una parafrasi o essere selezionata un'istruzione simile con un significato diverso. La regola non dichiara superata una decisione. Se le righe marcate occupano tutto lo spazio, una modifica può ancora uscire dal checkpoint. Per gli aggiornamenti importanti conviene usare un marcatore esplicito.

### `/jev-compact init`

Recupero straordinario per una sessione già troppo grande. Due passaggi locali, senza chiamate API, costruiscono un checkpoint di frammenti puntando al 45% della finestra. Il risultato viene scritto in una **copia** della sessione, su cui Pi si sposta; l'originale resta in `/resume`. Richiede una sessione salvata, un agente inattivo e un modello con finestra nota. Usa la funzione interna `prepareCompaction` di Pi (`dist/core/compaction/compaction.js`), che non è API pubblica: una versione futura di Pi potrebbe rompere `init` senza toccare la compattazione ordinaria.

## Limiti noti

- Un checkpoint estrattivo perde contesto attivo. Gli originali sono recuperabili, ma il modello deve richiederli.
- Dettagli non marcati di vecchie richieste possono uscire dal checkpoint quando si raggiunge il limite di 6.000 token; restano recuperabili con `jev_recall`.
- La modalità `summary` non ha mai prodotto un riepilogo accettato da un Qwen locale entro 20 s. Conviene `fast`, salvo modelli veloci.
- Eliminare il file di sessione elimina gli originali recuperabili. Nelle sessioni `--no-session` restano solo in memoria.
- I test offline della versione 0.3.4 sono stati eseguiti su macOS con Pi 1.12.0 e Windows con Pi 1.5.2. Linux resta da verificare.

## Sviluppo

```sh
npm test
PI_PACKAGE_DIR="$(npm root -g)/@earendil-works/pi-coding-agent" npm run test:integration
TYPESAFE_API_KEY=... npm run test:live     # solo dati sintetici, inviati a TypeSafe
```

I test usano una cartella agent di Pi temporanea, mai la configurazione o il file chiave reali. Benchmark su sessione lunga: [bench/README.md](bench/README.md). Storico delle misure: [docs/VALIDATION.md](docs/VALIDATION.md), [docs/REVIEW-2026-10-29.md](docs/REVIEW-2026-10-29.md).

## Licenza

MIT, vedi [LICENSE](LICENSE).
