// Just the window. The scanning is all JavaScript, packed in here and run with node.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod app;
mod details;
mod engine;
mod files;
mod look;
mod report;
mod words;

use eframe::egui;

fn main() -> eframe::Result {
    let target = std::env::args().nth(1);
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_title("repo-autoruns")
            .with_inner_size([1080.0, 700.0])
            .with_min_inner_size([760.0, 460.0])
            .with_icon(look::icon()),
        ..Default::default()
    };
    eframe::run_native(
        "repo-autoruns",
        options,
        Box::new(|cc| Ok(Box::new(app::App::new(cc, target)))),
    )
}
