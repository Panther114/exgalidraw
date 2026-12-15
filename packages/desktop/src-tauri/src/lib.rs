// An embedded WebView2 has its own storage partition, even at the same URL.
// Use Edge's app window so the website owns both persistence and input handling.
#[cfg(target_os = "windows")]
fn open_workspace() -> bool {
    ["ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"]
        .iter()
        .filter_map(std::env::var_os)
        .map(|root| std::path::PathBuf::from(root).join(r"Microsoft\Edge\Application\msedge.exe"))
        .any(|edge| {
            edge.is_file()
                && std::process::Command::new(edge)
                    .args([
                        "--profile-directory=Default",
                        "--app=https://panther114.github.io/exgalidraw/",
                    ])
                    .spawn()
                    .is_ok()
        })
}

pub fn run() {
    #[cfg(target_os = "windows")]
    if !cfg!(debug_assertions) && !std::env::args_os().any(|arg| arg == "--legacy-local") {
        if !open_workspace() {
            // On machines without Edge, open the site in the default browser.
            std::process::Command::new("explorer.exe")
                .arg("https://panther114.github.io/exgalidraw/")
                .spawn()
                .expect("Could not open the Exgalidraw website");
        }
        return;
    }

    // Retain the original origin and identifier for exporting old desktop boards.
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("failed to start Exgalidraw");
}
