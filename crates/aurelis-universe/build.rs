#[cfg(feature = "desktop")]
fn main() {
    let manifest = tauri_build::AppManifest::new().commands(&[
        "subscribe",
        "enable_presence",
        "choose_folder",
        "control",
        "list_tracks",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("Could not prepare AURELIS desktop assets");
}

#[cfg(not(feature = "desktop"))]
fn main() {}
