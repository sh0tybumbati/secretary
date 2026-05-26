// Prevents a console window from appearing on Windows in release builds
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::net::TcpStream;
use std::time::Duration;
use tauri::Manager;
use tauri_plugin_shell::ShellExt;

const PORT: u16 = 47821;

fn wait_for_server() {
    for _ in 0..150 {
        if TcpStream::connect(format!("127.0.0.1:{}", PORT)).is_ok() {
            return;
        }
        std::thread::sleep(Duration::from_millis(200));
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            // Launch the secretary server as a sidecar
            app.shell().sidecar("secretary-server")?.spawn()?;

            let window = app.get_webview_window("main").unwrap();

            // Wait for the server to be ready, then navigate and show
            std::thread::spawn(move || {
                wait_for_server();
                let url = format!("http://localhost:{}", PORT).parse().unwrap();
                window.navigate(url).unwrap();
                window.show().unwrap();
            });

            Ok(())
        })
        .on_window_event(|window, event| {
            // Kill the sidecar when the window closes
            if let tauri::WindowEvent::Destroyed = event {
                window.app_handle().exit(0);
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
