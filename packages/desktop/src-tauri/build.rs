fn main() {
    // The web bundle is embedded at compile time; recompile whenever it changes.
    println!("cargo:rerun-if-changed=../../page/dist");
    tauri_build::build()
}
