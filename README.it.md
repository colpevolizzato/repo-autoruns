# repo-autoruns

[Read it in English](README.md)

Certe cartelle di progetto si mettono a eseguire comandi appena le tocchi. Ne apri una con VS Code e parte un task. Ci avvii un agente AI e scatta un hook. Scrivi `npm install` ed ecco uno script di postinstall.

Di solito va benissimo così. A volte no: girano [finti colloqui di lavoro](https://about.gitlab.com/blog/how-to-detect-and-prevent-contagious-interview-ide-attacks/) in cui il "test tecnico" che ti mandano installa un malware appena lo apri e clicchi su "Mi fido".

Quindi, prima di aprire una cartella che ti ha passato qualcun altro, falla controllare da questo. Ti dice cosa partirebbe da solo e quando. Legge i file e basta, non esegue niente di quello che trova, e non ha dipendenze.

## Come si usa

Serve Node.js 20 o più recente (e git, se usi `npx` così):

```sh
# un repo GitHub, senza clonarlo
npx github:colpevolizzato/repo-autoruns https://github.com/qualcuno/un-repo

# una cartella che hai già
npx github:colpevolizzato/repo-autoruns ./una-cartella
```

Con `--all` vedi anche le cose minori, con `--json` o `--markdown` cambi formato. Le altre opzioni e la GitHub Action sono spiegate nel [README in inglese](README.md).

## Come leggere il risultato

`SUSPICIOUS` vuol dire che parte da solo e in più ha l'aria losca: scarica qualcosa e lo esegue, lancia un font o un'immagine come fosse un programma, nasconde il codice, cose così. Non aprire la cartella finché non hai capito perché.

`RUNS` vuol dire che parte da solo. Quasi sempre è normalissimo. Leggi il comando e decidi tu.

`note` sono le cose che richiedono un passaggio in più da parte tua, oppure succedono solo dentro un container o in una sottocartella.

## Cosa non può fare

Non può dirti che un repo è sicuro. Se il malware sta dentro l'applicazione e parte solo quando sei tu a lanciare `npm start` o i test, questo non lo vede. E non guarda dentro le dipendenze.

I segnali d'allarme sono solo schemi, e chi sta attento può aggirarli. Per questo elenca tutto quello che parte da solo, non solo le cose sospette.

Se di un codice proprio non ti fidi, aprilo in una macchina virtuale.

## Licenza

È gratis. Se lo usi per scopi commerciali, cita l'autore. Tutto qui, i dettagli sono in [LICENSE](LICENSE).
