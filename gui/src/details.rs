// The right side of the window.
use std::path::Path;

use eframe::egui::{self, RichText};

use crate::files::open_in_notepad;
use crate::look::level_colour;
use crate::report::{clean, Finding, Level, Report};
use crate::words::{self, t};

fn section(ui: &mut egui::Ui, title: &str) {
    ui.add_space(14.0);
    ui.label(RichText::new(title).strong());
    ui.add_space(3.0);
}

pub fn show(ui: &mut egui::Ui, f: &Finding, root: Option<&Path>) {
    let dark = ui.visuals().dark_mode;
    ui.label(RichText::new(words::heading(f)).size(19.0).strong());
    ui.label(
        RichText::new(words::level_name(f.level))
            .color(level_colour(f.level, dark))
            .strong(),
    );
    ui.weak(format!("{} — {}", clean(&f.title), clean(&f.when)));

    if !f.command.is_empty() && f.command != f.file {
        section(ui, t("Comando", "Command"));
        let shown: String = f.command.lines().take(40).map(clean).collect::<Vec<_>>().join("\n");
        egui::Frame::new()
            .fill(ui.visuals().extreme_bg_color)
            .inner_margin(egui::Margin::same(8))
            .show(ui, |ui| {
                ui.set_width(ui.available_width());
                ui.add(egui::Label::new(RichText::new(shown).monospace()).wrap());
            });
        if ui.small_button(t("Copia comando", "Copy command")).clicked() {
            ui.ctx().copy_text(clean(&f.command));
        }
    }

    section(ui, t("File", "Files"));
    let declared = (t("dichiarato in", "declared in"), &f.file, Some(f.line));
    let loaded = f
        .follows
        .iter()
        .map(|p| (t("esegue o carica", "runs or loads"), p, None));
    for (role, path, line) in std::iter::once(declared).chain(loaded) {
        ui.horizontal(|ui| {
            if cfg!(windows)
                && root.is_some()
                && ui
                    .small_button(t("Apri", "Open"))
                    .on_hover_text(t("nel Blocco note", "in Notepad"))
                    .clicked()
            {
                open_in_notepad(root, path);
            }
            ui.weak(role);
            let mut shown = clean(path);
            if let Some(line) = line {
                shown = format!("{shown}:{line}");
            }
            ui.add(egui::Label::new(RichText::new(shown).monospace()).wrap());
        });
    }

    if !f.does.is_empty() || f.level != Level::Note {
        section(ui, t("Cosa fa", "What it does"));
        if f.does.is_empty() {
            ui.weak(t(
                "Leggendolo non si capisce: apri il file e controlla tu.",
                "Can't tell from reading it: open the file yourself.",
            ));
        } else {
            // the verb stays at the top, next to the first of its targets
            for (kind, targets) in f.grouped() {
                ui.horizontal_top(|ui| {
                    let width = egui::vec2(110.0, 18.0);
                    ui.allocate_ui_with_layout(width, egui::Layout::left_to_right(egui::Align::Min), |ui| {
                        ui.set_min_size(width);
                        ui.weak(words::verb(kind));
                    });
                    ui.add(egui::Label::new(RichText::new(targets.join("\n")).monospace()).wrap());
                });
                ui.add_space(3.0);
            }
        }
    }

    if !f.warnings.is_empty() {
        section(ui, t("Perché conviene guardarlo", "Why it is worth a look"));
        for warning in &f.warnings {
            ui.horizontal_wrapped(|ui| {
                ui.label(RichText::new("!").color(level_colour(Level::Suspicious, dark)).strong());
                ui.label(warning);
            });
        }
    }
}

pub fn summary(ui: &mut egui::Ui, report: &Report) {
    let lists = [
        (t("Programmi che avvia", "Programs it starts"), report.totals("starts")),
        (
            t("Indirizzi che contatta", "Addresses it contacts"),
            report.totals("contacts"),
        ),
        (t("File che cancella", "Files it deletes"), report.totals("deletes")),
        (t("File che scrive", "Files it writes"), report.totals("writes")),
        (
            t("Pacchetti che installa", "Packages it installs"),
            report.totals("installs"),
        ),
        (
            t("Tutti i file coinvolti", "All files involved"),
            report.files_involved(),
        ),
    ];
    for (title, items) in lists {
        if items.is_empty() {
            continue;
        }
        section(ui, &format!("{title} ({})", items.len()));
        for item in items.iter().take(200) {
            ui.monospace(item);
        }
    }
    ui.add_space(16.0);
    ui.weak(words::disclaimer());
}
