// All the text, Italian or English depending on the language of Windows.
use std::sync::OnceLock;

use crate::report::{clean, Finding, Level, Report};

pub const TRIGGERS: [&str; 5] = ["open", "shell", "install", "git", "build"];

#[cfg(windows)]
fn system_is_italian() -> bool {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetUserDefaultUILanguage() -> u16;
    }
    // the low 10 bits are the language, 0x10 is Italian
    (unsafe { GetUserDefaultUILanguage() } & 0x3ff) == 0x10
}

#[cfg(not(windows))]
fn system_is_italian() -> bool {
    std::env::var("LANG").is_ok_and(|l| l.starts_with("it"))
}

fn italian() -> bool {
    static ITALIAN: OnceLock<bool> = OnceLock::new();
    *ITALIAN.get_or_init(system_is_italian)
}

pub fn t(it: &'static str, en: &'static str) -> &'static str {
    if italian() {
        it
    } else {
        en
    }
}

pub fn level_name(level: Level) -> &'static str {
    match level {
        Level::Suspicious => t("SOSPETTO", "SUSPICIOUS"),
        Level::Runs => t("Parte da solo", "Runs by itself"),
        Level::Note => t("Voce minore", "Minor"),
    }
}

pub fn trigger_name(trigger: &str) -> &'static str {
    match trigger {
        "open" => t("QUANDO APRI LA CARTELLA", "WHEN YOU OPEN THE FOLDER"),
        "shell" => t("QUANDO ENTRI DA TERMINALE", "WHEN YOU ENTER IT IN A TERMINAL"),
        "install" => t("QUANDO INSTALLI LE DIPENDENZE", "WHEN YOU INSTALL DEPENDENCIES"),
        "git" => t("QUANDO USI GIT", "WHEN YOU USE GIT"),
        _ => t("QUANDO COMPILI", "WHEN YOU BUILD"),
    }
}

// the scanner's title is English; in Italian use our name plus whatever it quotes
pub fn heading(f: &Finding) -> String {
    let title = clean(&f.title);
    if !italian() {
        return title;
    }
    let Some(name) = italian_name(&f.id) else { return title };
    match (title.find('"'), title.rfind('"')) {
        (Some(first), Some(last)) if last > first => format!("{name} {}", &title[first..=last]),
        _ => name.to_string(),
    }
}

fn italian_name(id: &str) -> Option<&'static str> {
    Some(match id {
        "vscode-task" => "Task di VS Code",
        "vscode-auto-tasks" => "VS Code: task automatici attivati",
        "vscode-terminal" => "Profilo del terminale di VS Code",
        "vscode-tool-path" => "VS Code usa un programma del repo",
        "agent-hook" => "Hook di un agente AI",
        "agent-helper" => "Comando ausiliario di un agente AI",
        "agent-permissions" => "L’agente AI salta delle conferme",
        "api-redirect" => "Richieste AI mandate a un altro server",
        "risky-env" => "Variabile d’ambiente rischiosa",
        "mcp-server" => "Server MCP",
        "mcp-remote" => "Server MCP remoto",
        "hidden-instructions" => "Testo nascosto nelle istruzioni per l’AI",
        "devcontainer-host" => "Dev container: comando sul TUO computer",
        "devcontainer" => "Comando dentro il dev container",
        "devcontainer-access" => "Il dev container può controllare il PC",
        "jetbrains-startup" => "Avvio automatico di JetBrains",
        "vim-local" => "Configurazione Vim del progetto",
        "emacs-local" => "Codice Emacs nella cartella",
        "npm-script" => "Script di installazione npm",
        "binding-gyp" => "Compilazione di codice nativo",
        "npmrc" => "Impostazione di .npmrc",
        "pnpmfile" => "Codice eseguito da pnpm",
        "yarn-path" => "Yarn sostituito da una copia nel repo",
        "yarn-plugin" => "Plugin di Yarn nel repo",
        "composer-script" => "Script di Composer",
        "setup-py" => "setup.py di Python",
        "python-backend" => "Backend di build Python nel repo",
        "gemfile" => "Gemfile (codice Ruby)",
        "direnv" => "Script di direnv",
        "mise-hook" => "Hook di mise",
        "mise-env" => "Script caricato da mise",
        "mise-exec" => "Comando nella configurazione di mise",
        "git-hook" => "Hook di git attivo",
        "git-config" => "Git esegue un programma",
        "git-submodule" => "Comando in un submodule",
        "shared-git-hook" => "Hook di git condiviso",
        "hook-manager" => "Gestore di hook di git",
        "cargo-build" => "Script di build di Cargo",
        "cargo-config" => "Impostazione di Cargo",
        "wrapper-url" => "Build scaricata da un indirizzo non ufficiale",
        "gradle" => "File di Gradle",
        "maven-extension" => "Estensione di Maven",
        "msbuild-exec" => "Comandi di MSBuild",
        "unreadable" => "File illeggibile: controllalo a mano",
        _ => return None,
    })
}

pub fn signal(id: &str, english: &str) -> String {
    if !italian() {
        return english.to_string();
    }
    let text = match id {
        "download-and-run" => "scarica codice e lo esegue subito",
        "runs-data-file" => "esegue un file che non è codice (font, immagine, testo…)",
        "decode-and-run" => "decodifica codice nascosto e lo esegue",
        "raw-ip" => "contatta un server con il solo indirizzo IP",
        "network" => "usa la rete",
        "throwaway-host" => "parla con un servizio di paste, tunnel, link brevi o webhook",
        "dynamic-code" => "costruisce codice mentre gira",
        "secrets" => "tocca posti dove stanno chiavi, token o portafogli",
        "hidden" => "nasconde la finestra o l’output, o resta attivo in background",
        "padding" => "spinge del codice fuori dallo schermo con tanti spazi",
        "obfuscated" => "è offuscato",
        "blob" => "contiene un grosso blocco codificato",
        "invisible-text" => "contiene testo invisibile",
        "binary" => "è un programma compilato, non codice leggibile",
        "api-redirect" => "la tua chiave API e le tue richieste finirebbero lì",
        "embedded-repo" => "sta in un repository git nascosto dentro questo",
        "submodule-injection" => "è un modo noto di attaccare git",
        _ => return english.to_string(),
    };
    text.to_string()
}

pub fn verb(kind: &str) -> &'static str {
    match kind {
        "starts" => t("Avvia", "Starts"),
        "opens" => t("Apre", "Opens"),
        "contacts" => t("Si collega a", "Contacts"),
        "network" => t("Usa la rete", "Uses the network"),
        "installs" => t("Installa", "Installs"),
        "reads" => t("Legge", "Reads"),
        "writes" => t("Scrive o crea", "Writes"),
        "deletes" => t("Cancella", "Deletes"),
        _ => t("Legge variabili", "Reads variables"),
    }
}

pub fn unnamed(kind: &str) -> &'static str {
    match kind {
        "starts" => t("un programma scelto mentre gira", "a program chosen while running"),
        "network" => t("indirizzo non scritto in chiaro", "address not written in clear"),
        "installs" => t("le dipendenze", "the dependencies"),
        "writes" | "deletes" => t("file decisi mentre gira", "files named while running"),
        _ => "",
    }
}

pub fn disclaimer() -> &'static str {
    t(
        "“Cosa fa” è ricavato leggendo il codice, senza eseguirlo: qualcosa può sfuggire.",
        "“What it does” comes from reading the code, not running it, so it can miss things.",
    )
}

pub fn text_report(report: &Report) -> String {
    let mut out = format!(
        "repo-autoruns - {}\r\n{} {}\r\n",
        clean(&report.target),
        report.files_checked,
        t("file controllati", "files checked")
    );
    for f in &report.findings {
        out += &format!(
            "\r\n----------------------------------------\r\n[{}] {}\r\n",
            level_name(f.level),
            heading(f)
        );
        out += &format!(
            "{}\r\n{} - {}\r\n",
            trigger_name(&f.trigger),
            clean(&f.title),
            clean(&f.when)
        );
        if !f.command.is_empty() {
            out += &format!("\r\n{}: {}\r\n", t("Comando", "Command"), clean(&f.command));
        }
        out += &format!(
            "{}: {}:{}\r\n",
            t("Dichiarato in", "Declared in"),
            clean(&f.file),
            f.line
        );
        for loaded in &f.follows {
            out += &format!("{}: {}\r\n", t("Esegue o carica", "Runs or loads"), clean(loaded));
        }
        for (kind, targets) in f.grouped() {
            out += &format!("{}: {}\r\n", verb(kind), targets.join(", "));
        }
        for warning in &f.warnings {
            out += &format!("! {warning}\r\n");
        }
    }
    out + &format!("\r\n{}\r\n", disclaimer())
}
