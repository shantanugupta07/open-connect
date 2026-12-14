pub mod p2p_file;
pub mod remote_control;

use tauri::Manager;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

#[tauri::command]
fn focus_main_window(app: tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        let panic_combo =
                            Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::Escape);
                        if shortcut == &panic_combo {
                            remote_control::disarm_control();
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.eval(
                                    "window.dispatchEvent(new CustomEvent('openconnect:panic-stop'))",
                                );
                            }
                        }
                    }
                })
                .build(),
        )
        .setup(|app| {
            let panic_combo =
                Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::Escape);
            let _ = app.global_shortcut().register(panic_combo);

            #[cfg(target_os = "linux")]
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.with_webview(|webview| {
                    use webkit2gtk::{PermissionRequestExt, SettingsExt, WebViewExt};
                    let wk_webview = webview.inner();
                    if let Some(settings) = wk_webview.settings() {
                        settings.set_enable_media_stream(true);
                        settings.set_enable_webrtc(true);
                        settings.set_enable_media_capabilities(true);
                    }
                    wk_webview.connect_permission_request(|_, request| {
                        request.allow();
                        true
                    });
                });
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            focus_main_window,
            remote_control::set_control_armed,
            remote_control::inject_remote_input,
            p2p_file::p2p_file_open,
            p2p_file::p2p_file_write,
            p2p_file::p2p_file_finish,
            p2p_file::p2p_file_abort,
            p2p_file::p2p_reveal_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Open-Connect desktop application");
}
