// What the scanner found, read from its JSON.
use std::path::PathBuf;

use serde_json::Value;

use crate::engine::home;
use crate::words::{self, t};

#[derive(PartialEq, Clone, Copy, Debug)]
pub enum Level {
    Suspicious = 0,
    Runs = 1,
    Note = 2,
}

pub struct Finding {
    pub id: String,
    pub level: Level,
    pub trigger: String,
    pub title: String,
    pub file: String, // kept as it is, needed to open the file
    pub line: u64,
    pub command: String,
    pub when: String,
    pub follows: Vec<String>,
    pub does: Vec<(String, String)>,
    pub warnings: Vec<String>,
}

pub struct Report {
    pub target: String,
    pub root: Option<PathBuf>, // None for GitHub links
    pub files_checked: u64,
    pub notes: Vec<String>,
    pub findings: Vec<Finding>,
}

impl Finding {
    // [("contacts", ["a", "b"]), ("starts", ["node"])], in the scanner's order
    pub fn grouped(&self) -> Vec<(&str, Vec<String>)> {
        let mut groups: Vec<(&str, Vec<String>)> = Vec::new();
        for (kind, target) in &self.does {
            let shown = if target.is_empty() {
                words::unnamed(kind).to_string()
            } else {
                clean(target)
            };
            match groups.iter_mut().find(|g| g.0 == kind) {
                Some(group) => {
                    if !group.1.contains(&shown) {
                        group.1.push(shown);
                    }
                }
                None => groups.push((kind, vec![shown])),
            }
        }
        groups
    }
}

impl Report {
    pub fn totals(&self, kind: &str) -> Vec<String> {
        let all = self
            .findings
            .iter()
            .flat_map(|f| &f.does)
            .filter(|(k, target)| k == kind && !target.is_empty());
        unique(all.map(|(_, target)| clean(target)))
    }

    pub fn files_involved(&self) -> Vec<String> {
        unique(
            self.findings
                .iter()
                .flat_map(|f| std::iter::once(&f.file).chain(&f.follows))
                .map(|p| clean(p)),
        )
    }
}

fn unique(items: impl Iterator<Item = String>) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    items.filter(|item| seen.insert(item.clone())).collect()
}

// Everything comes from the scanned repo: spell out invisible characters, so a
// right-to-left trick can't disguise a file name.
pub fn clean(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        let code = c as u32;
        let invisible = matches!(code, 0xAD | 0x61C | 0x180E | 0x200B..=0x200F | 0x2028..=0x202E | 0x2060..=0x206F | 0xFEFF | 0xFFF9..=0xFFFB | 0xE0000..=0xE007F);
        match c {
            '\n' => out.push_str(" / "),
            '\t' => out.push(' '),
            '\r' => {}
            _ if c.is_control() || invisible => out.push_str(&format!("<U+{code:04X}>")),
            _ => out.push(c),
        }
    }
    out
}

fn text(value: &Value, key: &str) -> String {
    value[key].as_str().unwrap_or_default().to_string()
}

fn list<'a>(value: &'a Value, key: &str) -> &'a [Value] {
    value[key].as_array().map(Vec::as_slice).unwrap_or_default()
}

pub fn parse(json: &[u8]) -> Result<Report, String> {
    let data: Value = serde_json::from_slice(json).map_err(|e| e.to_string())?;
    let findings = list(&data, "findings").iter().map(finding).collect();
    let target = text(&data, "target");
    let root = Some(PathBuf::from(&target)).filter(|p| p.is_dir() || !target.starts_with("github.com/"));
    Ok(Report {
        root: root.map(|p| if p.is_relative() { home().join(p) } else { p }),
        files_checked: data["filesChecked"].as_u64().unwrap_or(0),
        notes: list(&data, "notes")
            .iter()
            .filter_map(Value::as_str)
            .map(str::to_string)
            .collect(),
        findings,
        target,
    })
}

fn finding(f: &Value) -> Finding {
    let file = text(f, "file");
    let mut warnings: Vec<String> = Vec::new();
    for signal in list(f, "signals") {
        let place = text(signal, "file");
        let what = words::signal(&text(signal, "id"), &text(signal, "message"));
        let line = if place.is_empty() || place == file {
            what
        } else {
            format!("{}: {what}", clean(&place))
        };
        if !warnings.contains(&line) {
            warnings.push(line);
        }
    }
    if f["truncated"] == true {
        warnings.push(
            t(
                "Carica più file di quelli controllati.",
                "It loads more files than were checked.",
            )
            .to_string(),
        );
    }
    Finding {
        id: text(f, "id"),
        level: match f["level"].as_str() {
            Some("suspicious") => Level::Suspicious,
            Some("note") => Level::Note,
            _ => Level::Runs,
        },
        trigger: text(f, "trigger"),
        title: text(f, "title"),
        line: f["line"].as_u64().unwrap_or(1),
        command: text(f, "command"),
        when: text(f, "when"),
        follows: list(f, "follows")
            .iter()
            .filter_map(Value::as_str)
            .map(str::to_string)
            .collect(),
        does: list(f, "does")
            .iter()
            .map(|e| (text(e, "type"), text(e, "target")))
            .collect(),
        warnings,
        file,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_scanner_output() {
        let json = br#"{"target":"github.com/a/b","filesChecked":3,"notes":[],"findings":[{"id":"npm-script","level":"suspicious","trigger":"install","title":"x","file":"package.json","line":2,"command":"node a.js","when":"w","follows":["a.js"],"signals":[{"id":"network","message":"uses the network","file":"a.js"}],"does":[{"type":"starts","target":"node"},{"type":"starts","target":"node"},{"type":"network","target":""}]}]}"#;
        let report = parse(json).unwrap();
        assert!(report.root.is_none());
        let f = &report.findings[0];
        assert_eq!(f.level, Level::Suspicious);
        assert_eq!(f.grouped().len(), 2);
        assert_eq!(f.grouped()[0].1, vec!["node"]);
        assert_eq!(report.files_involved(), vec!["package.json", "a.js"]);
    }

    #[test]
    fn invisible_characters_are_spelled_out() {
        assert_eq!(clean("a\u{202E}b\u{E0041}c\nd\x1b"), "a<U+202E>b<U+E0041>c / d<U+001B>");
    }
}
