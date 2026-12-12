/// Runs the desktop shell. The window closes the process directly: there is no tray icon or
/// background mode, and the web editor in `packages/page` is loaded unchanged.
pub fn run() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("failed to start Exgalidraw");
}
