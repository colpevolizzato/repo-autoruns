// Opening files from the scanned folder, and saving the report.
use std::path::{Path, PathBuf};

use crate::report::Report;
use crate::words::{self, t};

// Notepad on purpose: opening with the default program could run the file.
pub fn open_in_notepad(root: Option<&Path>, file: &str) {
    let Some(root) = root else { return };
    let (Ok(root), Ok(full)) = (root.canonicalize(), root.join(file).canonicalize()) else {
        return;
    };
    if !full.starts_with(&root) || !full.is_file() {
        return;
    }
    // notepad does not understand the \\?\ prefix canonicalize adds
    let plain = full.display().to_string();
    let plain = plain.strip_prefix(r"\\?\").map(str::to_string).unwrap_or(plain);
    let windows = std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into());
    let notepad = PathBuf::from(windows).join("System32").join("notepad.exe");
    let _ = std::process::Command::new(notepad).arg(plain).spawn();
}

pub fn save_report(report: &Report) -> String {
    let Some(path) = rfd::FileDialog::new()
        .set_file_name("autoruns-report.txt")
        .add_filter("txt", &["txt"])
        .save_file()
    else {
        return String::new();
    };
    match std::fs::write(&path, words::text_report(report)) {
        Ok(()) => t("Report salvato.", "Report saved.").to_string(),
        Err(error) => error.to_string(),
    }
}
