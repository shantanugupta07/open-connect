use enigo::{Enigo, Settings};
use open_connect_desktop_lib::remote_control::{inject_event_direct, RemoteInputEvent};
use std::io::{self, BufRead};

fn main() {
    let mut enigo = match Enigo::new(&Settings::default()) {
        Ok(e) => e,
        Err(err) => {
            eprintln!("Failed to initialize OS input engine: {err}");
            std::process::exit(1);
        }
    };

    let stdin = io::stdin();
    for line in stdin.lock().lines() {
        let Ok(raw) = line else {
            break;
        };
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Ok(event) = serde_json::from_str::<RemoteInputEvent>(trimmed) {
            let _ = inject_event_direct(&mut enigo, event);
        }
    }
}
