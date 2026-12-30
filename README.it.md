# repo-autoruns

**Scopri cosa si esegue da solo in un repository, prima di aprirlo.**

[English](README.md)

Aprire una cartella non è più un gesto innocuo. Gli editor avviano task, gli agenti AI eseguono hook e server MCP, i gestori di pacchetti lanciano script di installazione, git esegue i suoi hook. Chi attacca lo sa: nella campagna "Contagious Interview" finti recruiter mandano agli sviluppatori un test tecnico il cui `.vscode/tasks.json` [esegue malware appena la cartella viene aperta e autorizzata](https://about.gitlab.com/blog/how-to-detect-and-prevent-contagious-interview-ide-attacks/).

`repo-autoruns` elenca tutto questo in un unico posto. Non ha dipendenze e non esegue mai nulla del repository che analizza.

## Come si usa

Serve Node.js 20 o successivo, e git per la forma `npx github:`.

```sh
# Senza clonare: l'archivio viene letto in memoria, nulla viene scritto su disco
npx github:colpevolizzato/repo-autoruns https://github.com/qualcuno/un-repo

# Una cartella che hai già, per esempio un "test tecnico" ricevuto come zip
npx github:colpevolizzato/repo-autoruns ./una-cartella
```

Con `--all` vedi anche le note, con `--json` e `--markdown` cambi formato. Le altre opzioni e la GitHub Action per controllare le pull request sono descritte nel [README in inglese](README.md).

## Come leggere il risultato

- **SUSPICIOUS**: parte da solo *e* mostra segnali d'allarme. Per esempio scarica ed esegue codice, esegue un font o un'immagine come programma, decodifica codice nascosto oppure usa la rete nascondendo la finestra.
- **RUNS**: parte da solo. Di solito è legittimo: leggi il comando e decidi tu.
- **note**: serve un passaggio in più, gira in un container o riguarda una sottocartella.

## Cosa non fa

- **Non dice che un repository è sicuro.** Il malware nell'applicazione stessa, che parte quando sei *tu* a scrivere `npm start`, è fuori dal suo raggio. Lo stesso vale per il codice delle dipendenze.
- I segnali d'allarme sono ricerche di schemi noti: un attaccante attento può evitarli. Per questo ogni avvio automatico viene elencato, sospetto o no.
- Quasi tutti gli editor e gli agenti chiedono prima se ti fidi della cartella. Lo strumento descrive cosa succede dopo il tuo sì.

Per il codice di cui non ti fidi usa una macchina virtuale o un container usa e getta.

## Licenza

[MIT](LICENSE)
