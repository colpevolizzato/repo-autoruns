// Desktop window for repo-autoruns. All the scanning lives in the JavaScript
// side, which is packed into this program: we run it with node and draw the result.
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
