// Colours, fonts, icon.
use std::path::Path;
use std::sync::Arc;

use eframe::egui::{self, Color32};

use crate::report::Level;

pub fn level_colour(level: Level, dark: bool) -> Color32 {
    match (level, dark) {
        (Level::Suspicious, true) => Color32::from_rgb(255, 110, 105),
        (Level::Suspicious, false) => Color32::from_rgb(185, 35, 35),
        (Level::Runs, true) => Color32::from_rgb(235, 170, 70),
        (Level::Runs, false) => Color32::from_rgb(160, 92, 0),
        (Level::Note, _) => Color32::from_rgb(128, 134, 142),
    }
}

pub fn ok_colour(dark: bool) -> Color32 {
    if dark {
        Color32::from_rgb(105, 195, 125)
    } else {
        Color32::from_rgb(30, 115, 55)
    }
}

pub fn setup(ctx: &egui::Context) {
    // use the Windows fonts when they're there, egui's own otherwise
    let mut fonts = egui::FontDefinitions::default();
    for (name, file, family) in [
        ("ui", "segoeui.ttf", egui::FontFamily::Proportional),
        ("mono", "consola.ttf", egui::FontFamily::Monospace),
    ] {
        if let Ok(bytes) = std::fs::read(Path::new("C:\\Windows\\Fonts").join(file)) {
            fonts
                .font_data
                .insert(name.into(), Arc::new(egui::FontData::from_owned(bytes)));
            fonts.families.entry(family).or_default().insert(0, name.into());
        }
    }
    ctx.set_fonts(fonts);

    ctx.all_styles_mut(|style| {
        use egui::{FontId, TextStyle};
        style.text_styles.insert(TextStyle::Body, FontId::proportional(14.5));
        style.text_styles.insert(TextStyle::Button, FontId::proportional(14.5));
        style.text_styles.insert(TextStyle::Small, FontId::proportional(12.0));
        style.text_styles.insert(TextStyle::Monospace, FontId::monospace(13.0));
        style.spacing.button_padding = egui::vec2(10.0, 4.0);
        // the default grey for secondary text is hard to read
        style.visuals.weak_text_color = Some(Color32::from_gray(if style.visuals.dark_mode { 155 } else { 95 }));
        let widgets = &mut style.visuals.widgets;
        for w in [
            &mut widgets.noninteractive,
            &mut widgets.inactive,
            &mut widgets.hovered,
            &mut widgets.active,
            &mut widgets.open,
        ] {
            w.corner_radius = egui::CornerRadius::same(2);
        }
    });
}

// a tiny "play" mark, drawn here so there is no image file to ship
pub fn icon() -> egui::IconData {
    let size = 32u32;
    let mut rgba = Vec::with_capacity((size * size * 4) as usize);
    for y in 0..size as i32 {
        for x in 0..size as i32 {
            let play = (11..=23).contains(&x) && (y - 16).abs() <= (23 - x) * 2 / 3;
            rgba.extend_from_slice(if play { &[240, 160, 50, 255] } else { &[32, 36, 44, 255] });
        }
    }
    egui::IconData {
        rgba,
        width: size,
        height: size,
    }
}
