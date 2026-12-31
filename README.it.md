# repo-autoruns

([English here](README.md))

Anche solo aprire una cartella può far partire roba sul tuo PC: task di VS Code, hook degli agenti AI, script di `npm install`, hook di git... Di solito è innocua, ma non sempre. In giro ci sono [finti colloqui di lavoro](https://about.gitlab.com/blog/how-to-detect-and-prevent-contagious-interview-ide-attacks/) dove il "test tecnico" ti installa un malware appena lo apri e clicchi su "Mi fido".

Questo programmino guarda dentro una cartella (o un repo GitHub) e ti dice cosa partirebbe da solo. Legge soltanto, non esegue niente, e oltre a Node non serve installare altro.

## Provalo

Serve Node 20 o più recente (e git se usi `npx`):

```sh
npx github:colpevolizzato/repo-autoruns https://github.com/qualcuno/un-repo
npx github:colpevolizzato/repo-autoruns ./una-cartella
```

Con un link GitHub non devi nemmeno clonare, e di solito scarica solo i pochi file che servono: bastano pochi secondi anche su repo enormi.

## Programma desktop

Se non vuoi scrivere comandi, scarica `repo-autoruns.exe` dall'[ultima release](https://github.com/colpevolizzato/repo-autoruns/releases/latest). È un file solo, mettilo dove vuoi. Serve Node installato, e Windows potrebbe avvisarti perché non è firmato.

Incolla un link o trascinaci sopra una cartella. A sinistra c'è l'elenco, e per ogni voce vedi quale file la dichiara, quali file esegue e cosa sembrano fare. "Apri" mostra il file nel Blocco note, mai con il programma che lo eseguirebbe.

L'ho provato solo su Windows.

## Cosa vogliono dire le scritte

- `SUSPICIOUS`: parte da solo *e* puzza (scarica ed esegue roba, lancia un font come se fosse codice, nasconde quello che fa...). Prima di aprire, capisci perché.
- `RUNS`: parte da solo. Quasi sempre va bene, leggi il comando.
- `note`: richiede un passaggio in più da parte tua, o succede solo in un container o in una sottocartella. Si vede con `--all`.

Le altre opzioni te le spiega `--help`. Per la GitHub Action guarda il [README in inglese](README.md).

## Cosa non fa

Non ti dice che un repo è sicuro. Il malware nascosto nell'applicazione, che aspetta che sia *tu* a scrivere `npm start`, passa liscio, e anche quello nelle dipendenze. I segnali d'allarme sono solo schemi: per questo elenca tutto e non solo le cose che fanno paura.

E se di qualcosa proprio non ti fidi, usa una macchina virtuale.

## Licenza

[MIT](LICENSE). È gratis e open source.

## Grazie

Grazie a tutti quelli che mi danno credito. Non siete obbligati, quindi vale ancora di più.
