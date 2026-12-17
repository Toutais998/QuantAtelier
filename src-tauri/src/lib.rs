//! QuantAtelier desktop backend: pure-Rust Tauri 2 shell with local data commands.
//!
//! The frontend (`../web`) is served directly by Tauri; market data lookup, local
//! caching, and public exchange fetching are implemented in Rust without plugins.

pub mod commands;
pub mod fetcher;
pub mod storage;

/// Start the Tauri application with all QuantAtelier IPC commands registered.
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            commands::qa_health,
            commands::qa_list_datasets,
            commands::qa_get_dataset,
            commands::qa_fetch_market,
            commands::qa_paper_status,
        ])
        .run(tauri::generate_context!())
        .expect("error while running QuantAtelier");
}
