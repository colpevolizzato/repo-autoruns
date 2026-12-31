// Runs the scanner that is packed into this program.
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

use crate::report::{self, Report};
use crate::words::t;

// The scanner travels inside the program, so the .exe works from anywhere.
macro_rules! packed {
    ($path:literal) => {
        ($path, include_str!(concat!("../../", $path)))
    };
}

const ENGINE: &[(&str, &str)] = &[
    packed!("package.json"),
    packed!("src/cli.js"),
    packed!("src/index.js"),
    packed!("src/input/archive.js"),
    packed!("src/input/folder.js"),
    packed!("src/input/github.js"),
    packed!("src/input/parse.js"),
    packed!("src/input/source.js"),
    packed!("src/output/baseline.js"),
    packed!("src/output/report.js"),
    packed!("src/scan/detectors/agents.js"),
    packed!("src/scan/detectors/build.js"),
    packed!("src/scan/detectors/editors.js"),
    packed!("src/scan/detectors/git.js"),
    packed!("src/scan/detectors/helpers.js"),
    packed!("src/scan/detectors/index.js"),
    packed!("src/scan/detectors/install.js"),
    packed!("src/scan/detectors/shell.js"),
    packed!("src/scan/effects.js"),
    packed!("src/scan/follow.js"),
    packed!("src/scan/scan.js"),
    packed!("src/scan/signals.js"),
    packed!("src/target.js"),
];

// Unpacked into a brand new temporary folder for each scan and removed after,
// so nobody can leave a doctored copy there for us to run.
struct Unpacked(PathBuf);

impl Unpacked {
    fn new() -> std::io::Result<Self> {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("repo-autoruns-{}-{stamp}", std::process::id()));
        std::fs::create_dir(&dir)?; // fails if something is already there
        let unpacked = Unpacked(dir);
        for (name, content) in ENGINE {
            let path = unpacked.0.join(name);
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent)?;
            }
            std::fs::write(path, content)?;
        }
        Ok(unpacked)
    }
}

impl Drop for Unpacked {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

// relative folders are relative to where the program is
pub fn home() -> PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(Path::to_path_buf))
        .unwrap_or_else(std::env::temp_dir)
}

pub fn run(target: &str) -> Result<Report, String> {
    let engine = Unpacked::new().map_err(|e| e.to_string())?;

    let mut node = Command::new("node");
    node.arg(engine.0.join("src").join("cli.js"))
        .args(["--json", "--fail-on", "never", "--"])
        .arg(target);
    node.current_dir(home());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        node.creation_flags(0x0800_0000); // no console window
    }

    let output = node.output().map_err(|_| {
        t(
            "Node.js non trovato. Installalo da nodejs.org e riprova.",
            "Node.js not found. Install it from nodejs.org and try again.",
        )
        .to_string()
    })?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr)
            .replace("repo-autoruns: ", "")
            .trim()
            .to_string());
    }
    report::parse(&output.stdout)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_scanner_file_is_packed() {
        let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("src");
        let mut folders = vec![src.clone()];
        while let Some(folder) = folders.pop() {
            for entry in std::fs::read_dir(folder).unwrap().flatten() {
                let path = entry.path();
                if path.is_dir() {
                    folders.push(path);
                    continue;
                }
                let name = format!("src/{}", path.strip_prefix(&src).unwrap().display()).replace('\\', "/");
                // the GitHub Action is not part of the program
                assert!(
                    name == "src/action.js" || ENGINE.iter().any(|(packed, _)| *packed == name),
                    "{name} is missing from ENGINE"
                );
            }
        }
    }

    #[test]
    fn the_packed_scanner_really_scans() {
        let folder = std::env::temp_dir().join(format!("repo-autoruns-test-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(
            folder.join("package.json"),
            r#"{"scripts":{"postinstall":"node a.js"}}"#,
        )
        .unwrap();
        let report = run(folder.to_str().unwrap());
        std::fs::remove_dir_all(&folder).unwrap();
        let report = report.unwrap();
        assert_eq!(report.findings[0].id, "npm-script");
    }
}
