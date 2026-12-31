// The window: what it remembers, and where everything goes.
use std::sync::mpsc;

use eframe::egui::{self, Color32, RichText};

use crate::look::{level_colour, ok_colour};
use crate::report::{clean, Finding, Level, Report};
use crate::words::{self, t, TRIGGERS};
use crate::{details, engine, files, look};

#[derive(PartialEq, Clone, Copy)]
enum Tab {
    Details,
    Summary,
}

pub struct App {
    target: String,
    report: Option<Report>,
    error: Option<String>,
    pending: Option<mpsc::Receiver<Result<Report, String>>>,
    selected: usize,
    filter: String,
    show: [bool; 3], // suspicious, automatic, minor
    tab: Tab,
    notice: String,
}

impl App {
    pub fn new(cc: &eframe::CreationContext, target: Option<String>) -> Self {
        look::setup(&cc.egui_ctx);
        let mut app = App {
            target: target.unwrap_or_default(),
            report: None,
            error: None,
            pending: None,
            selected: 0,
            filter: String::new(),
            show: [true, true, false],
            tab: Tab::Details,
            notice: String::new(),
        };
        if !app.target.is_empty() {
            app.start(&cc.egui_ctx);
        }
        app
    }

    fn start(&mut self, ctx: &egui::Context) {
        // "copy as path" in Explorer adds quotes
        let target = self.target.trim().trim_matches('"').to_string();
        if target.is_empty() || self.pending.is_some() {
            return;
        }
        let (send, receive) = mpsc::channel();
        let ctx = ctx.clone();
        std::thread::spawn(move || {
            let _ = send.send(engine::run(&target));
            ctx.request_repaint();
        });
        self.pending = Some(receive);
        self.report = None;
        self.error = None;
        self.notice.clear();
    }

    fn collect(&mut self) {
        let Some(receive) = &self.pending else { return };
        let answer = match receive.try_recv() {
            Ok(answer) => answer,
            Err(mpsc::TryRecvError::Empty) => return,
            Err(mpsc::TryRecvError::Disconnected) => Err("scanner stopped".to_string()),
        };
        self.pending = None;
        match answer {
            Ok(report) => {
                // start on the worst thing found
                self.selected = report
                    .findings
                    .iter()
                    .position(|f| f.level == Level::Suspicious)
                    .unwrap_or(0);
                self.show[2] = report.findings.iter().all(|f| f.level == Level::Note);
                self.tab = Tab::Details;
                self.report = Some(report);
            }
            Err(message) => self.error = Some(message),
        }
    }

    // indexes of the findings that pass the filters, grouped the way they're listed
    fn visible(&self) -> Vec<usize> {
        let Some(report) = &self.report else { return Vec::new() };
        let needle = self.filter.to_lowercase();
        let mut found = Vec::new();
        for trigger in TRIGGERS {
            for (i, f) in report.findings.iter().enumerate() {
                if f.trigger != trigger || !self.show[f.level as usize] {
                    continue;
                }
                let text = format!("{} {} {} {}", words::heading(f), f.file, f.command, f.follows.join(" "));
                if needle.is_empty() || text.to_lowercase().contains(&needle) {
                    found.push(i);
                }
            }
        }
        found
    }

    fn top_bar(&mut self, ui: &mut egui::Ui) {
        let busy = self.pending.is_some();
        ui.add_space(6.0);
        ui.horizontal(|ui| {
            let buttons = 210.0;
            let field = egui::TextEdit::singleline(&mut self.target)
                .hint_text(t(
                    "Cartella, oppure https://github.com/utente/repo",
                    "Folder, or https://github.com/owner/repo",
                ))
                .desired_width((ui.available_width() - buttons).max(200.0))
                .margin(egui::Margin::symmetric(8, 5));
            let typed = ui.add(field);
            let enter = typed.lost_focus() && ui.input(|i| i.key_pressed(egui::Key::Enter));
            ui.add_enabled_ui(!busy, |ui| {
                if ui.button(t("Sfoglia…", "Browse…")).clicked() {
                    if let Some(folder) = rfd::FileDialog::new().pick_folder() {
                        self.target = folder.display().to_string();
                        self.start(ui.ctx());
                    }
                }
                let go = egui::Button::new(RichText::new(t("Analizza", "Scan")).color(Color32::WHITE))
                    .fill(Color32::from_rgb(35, 92, 180))
                    .min_size(egui::vec2(90.0, 0.0));
                if ui.add(go).clicked() || enter {
                    self.start(ui.ctx());
                }
            });
        });
        ui.add_space(6.0);
    }

    fn filter_bar(&mut self, ui: &mut egui::Ui) {
        let Some(report) = &self.report else { return };
        let count = |level| report.findings.iter().filter(|f| f.level == level).count();
        let counts = [count(Level::Suspicious), count(Level::Runs), count(Level::Note)];
        let dark = ui.visuals().dark_mode;

        let (colour, verdict) = if counts[0] > 0 {
            (
                level_colour(Level::Suspicious, dark),
                t(
                    "Non aprirla ancora: c’è qualcosa di sospetto",
                    "Do not open it yet: something looks suspicious",
                ),
            )
        } else if counts[1] > 0 {
            (
                level_colour(Level::Runs, dark),
                t(
                    "Alcune cose partirebbero da sole",
                    "Some things would start by themselves",
                ),
            )
        } else {
            (
                ok_colour(dark),
                t(
                    "Non parte niente da solo (ma non vuol dire che sia sicuro)",
                    "Nothing starts by itself (which doesn't make it safe)",
                ),
            )
        };
        ui.horizontal(|ui| {
            let (bar, _) = ui.allocate_exact_size(egui::vec2(5.0, 22.0), egui::Sense::hover());
            ui.painter().rect_filled(bar, 0.0, colour);
            ui.label(RichText::new(verdict).size(17.0).strong().color(colour));
        });
        ui.horizontal(|ui| {
            let names = [
                t("Sospetti", "Suspicious"),
                t("Automatici", "Automatic"),
                t("Minori", "Minor"),
            ];
            for i in 0..3 {
                ui.toggle_value(&mut self.show[i], format!("{}  {}", names[i], counts[i]));
            }
            ui.separator();
            ui.add(
                egui::TextEdit::singleline(&mut self.filter)
                    .hint_text(t("filtra per nome, file, comando", "filter by name, file, command"))
                    .desired_width(240.0),
            );
            ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                if ui.button(t("Salva report…", "Save report…")).clicked() {
                    self.notice = files::save_report(report);
                }
            });
        });
        ui.add_space(4.0);
    }

    fn list(&mut self, ui: &mut egui::Ui) {
        let visible = self.visible();
        if visible.is_empty() {
            ui.add_space(12.0);
            ui.weak(t("Nessuna voce con questi filtri.", "Nothing matches these filters."));
            return;
        }
        // keep the selection on something that is actually listed
        if !visible.contains(&self.selected) {
            self.selected = visible[0];
        }

        let mut moved = false;
        if !ui.ctx().egui_wants_keyboard_input() {
            let at = visible.iter().position(|&i| i == self.selected).unwrap_or(0);
            let (up, down) = ui.input(|i| (i.key_pressed(egui::Key::ArrowUp), i.key_pressed(egui::Key::ArrowDown)));
            if down && at + 1 < visible.len() {
                self.selected = visible[at + 1];
                moved = true;
            }
            if up && at > 0 {
                self.selected = visible[at - 1];
                moved = true;
            }
        }

        let Some(report) = &self.report else { return };
        egui::ScrollArea::vertical().auto_shrink(false).show(ui, |ui| {
            let mut group = "";
            for &i in &visible {
                let finding = &report.findings[i];
                if finding.trigger != group {
                    group = &finding.trigger;
                    ui.add_space(8.0);
                    ui.label(RichText::new(words::trigger_name(group)).small().strong().weak());
                    ui.add_space(2.0);
                }
                let response = row(ui, finding, i == self.selected);
                if response.clicked() {
                    self.selected = i;
                    self.tab = Tab::Details;
                }
                if moved && i == self.selected {
                    response.scroll_to_me(None);
                }
            }
        });
    }

    fn details(&mut self, ui: &mut egui::Ui) {
        let Some(report) = &self.report else { return };
        ui.horizontal(|ui| {
            ui.selectable_value(&mut self.tab, Tab::Details, t("Dettagli", "Details"));
            ui.selectable_value(
                &mut self.tab,
                Tab::Summary,
                t("Riepilogo di tutto", "Everything, summed up"),
            );
        });
        ui.separator();

        egui::ScrollArea::vertical()
            .id_salt(("details", self.selected, self.tab as u8))
            .auto_shrink(false)
            .show(ui, |ui| {
                if self.tab == Tab::Summary {
                    details::summary(ui, report);
                } else if let Some(finding) = report
                    .findings
                    .get(self.selected)
                    .filter(|f| self.show[f.level as usize])
                {
                    details::show(ui, finding, report.root.as_deref());
                }
            });
    }
}

impl eframe::App for App {
    fn ui(&mut self, ui: &mut egui::Ui, _frame: &mut eframe::Frame) {
        self.collect();

        let dropped = ui.input(|i| i.raw.dropped_files.first().map(|f| f.path().to_path_buf()));
        if let Some(path) = dropped.filter(|p| p.is_dir()) {
            self.target = path.display().to_string();
            self.start(ui.ctx());
        }

        egui::Panel::top("top").show(ui, |ui| {
            self.top_bar(ui);
            self.filter_bar(ui);
        });
        egui::Panel::bottom("status").show(ui, |ui| {
            ui.horizontal(|ui| {
                if let Some(report) = &self.report {
                    ui.weak(format!(
                        "{} {}",
                        report.files_checked,
                        t("file controllati", "files checked")
                    ));
                    ui.separator();
                    ui.weak(clean(&report.target));
                    for note in &report.notes {
                        ui.separator();
                        ui.weak(clean(note));
                    }
                } else {
                    ui.weak(t(
                        "Non viene eseguito niente di quello che analizzi.",
                        "Nothing you scan is ever executed.",
                    ));
                }
                ui.label(&self.notice);
            });
        });

        if self.report.as_ref().is_some_and(|r| !r.findings.is_empty()) {
            egui::Panel::left("list")
                .resizable(true)
                .default_size(400.0)
                .size_range(260.0..=640.0)
                .show(ui, |ui| self.list(ui));
            egui::CentralPanel::default().show(ui, |ui| self.details(ui));
            return;
        }

        egui::CentralPanel::default().show(ui, |ui| {
            ui.vertical_centered(|ui| {
                ui.add_space(ui.available_height() * 0.35);
                if self.pending.is_some() {
                    ui.spinner();
                    ui.label(t("Sto leggendo i file…", "Reading the files…"));
                } else if let Some(error) = &self.error {
                    ui.label(
                        RichText::new(clean(error)).color(level_colour(Level::Suspicious, ui.visuals().dark_mode)),
                    );
                } else if self.report.is_some() {
                    ui.label(RichText::new(t("Niente da segnalare.", "Nothing to report.")).size(17.0));
                } else {
                    ui.label(RichText::new(t("Trascina qui una cartella", "Drop a folder here")).size(20.0));
                    ui.weak(t(
                        "oppure incolla un link GitHub e premi Invio",
                        "or paste a GitHub link and press Enter",
                    ));
                }
            });
        });
    }
}

fn row(ui: &mut egui::Ui, finding: &Finding, selected: bool) -> egui::Response {
    let (area, response) = ui.allocate_exact_size(egui::vec2(ui.available_width(), 42.0), egui::Sense::click());
    let visuals = ui.visuals();
    if selected {
        ui.painter()
            .rect_filled(area, 2.0, visuals.selection.bg_fill.gamma_multiply(0.45));
    } else if response.hovered() {
        ui.painter()
            .rect_filled(area, 2.0, visuals.widgets.hovered.weak_bg_fill);
    }
    let bar = egui::Rect::from_min_size(area.min + egui::vec2(0.0, 3.0), egui::vec2(4.0, area.height() - 6.0));
    ui.painter()
        .rect_filled(bar, 0.0, level_colour(finding.level, visuals.dark_mode));

    let inner = egui::Rect::from_min_max(area.min + egui::vec2(12.0, 3.0), area.max - egui::vec2(4.0, 2.0));
    let mut text = ui.new_child(
        egui::UiBuilder::new()
            .max_rect(inner)
            .layout(egui::Layout::top_down(egui::Align::Min)),
    );
    text.spacing_mut().item_spacing.y = 0.0;
    text.add(
        egui::Label::new(RichText::new(words::heading(finding)).strong())
            .truncate()
            .selectable(false),
    );
    let place = format!("{}:{}", clean(&finding.file), finding.line);
    text.add(
        egui::Label::new(RichText::new(place).small().weak())
            .truncate()
            .selectable(false),
    );
    response
}
