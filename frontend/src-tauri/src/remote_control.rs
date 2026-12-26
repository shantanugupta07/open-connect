use enigo::{Axis, Button, Coordinate, Direction, Enigo, Key, Keyboard, Mouse, Settings};
use serde::Deserialize;
use std::cell::RefCell;
use std::sync::atomic::{AtomicBool, Ordering};

static CONTROL_ARMED: AtomicBool = AtomicBool::new(false);

thread_local! {
    static ENIGO_INSTANCE: RefCell<Option<Enigo>> = const { RefCell::new(None) };
}

#[derive(Debug, Deserialize)]
#[serde(tag = "t", rename_all = "lowercase")]
pub enum RemoteInputEvent {
    Move { x: f64, y: f64 },
    Down { btn: String, x: f64, y: f64 },
    Up { btn: String, x: f64, y: f64 },
    Wheel { dx: i32, dy: i32 },
    Key { action: String, code: String, key: String },
}

pub fn disarm_control() {
    CONTROL_ARMED.store(false, Ordering::SeqCst);
}

#[tauri::command]
pub fn set_control_armed(armed: bool) {
    CONTROL_ARMED.store(armed, Ordering::SeqCst);
}

#[tauri::command]
pub fn inject_remote_input(event: RemoteInputEvent) -> Result<(), String> {
    if !CONTROL_ARMED.load(Ordering::SeqCst) {
        return Ok(());
    }

    ENIGO_INSTANCE.with(|cell| {
        let mut guard = cell.borrow_mut();
        if guard.is_none() {
            let enigo = Enigo::new(&Settings::default())
                .map_err(|e| format!("Failed to initialize OS input engine: {e}"))?;
            *guard = Some(enigo);
        }
        let enigo = guard.as_mut().unwrap();
        inject_event_direct(enigo, event)
    })
}

pub fn inject_event_direct(enigo: &mut Enigo, event: RemoteInputEvent) -> Result<(), String> {
    match event {
        RemoteInputEvent::Move { x, y } => {
            move_normalized(enigo, x, y)?;
        }
        RemoteInputEvent::Down { btn, x, y } => {
            move_normalized(enigo, x, y)?;
            enigo
                .button(map_button(&btn), Direction::Press)
                .map_err(|e| e.to_string())?;
        }
        RemoteInputEvent::Up { btn, x, y } => {
            move_normalized(enigo, x, y)?;
            enigo
                .button(map_button(&btn), Direction::Release)
                .map_err(|e| e.to_string())?;
        }
        RemoteInputEvent::Wheel { dx, dy } => {
            if dy != 0 {
                let steps = (dy / 40).clamp(-10, 10);
                if steps != 0 {
                    enigo
                        .scroll(steps, Axis::Vertical)
                        .map_err(|e| e.to_string())?;
                }
            }
            if dx != 0 {
                let steps = (dx / 40).clamp(-10, 10);
                if steps != 0 {
                    enigo
                        .scroll(steps, Axis::Horizontal)
                        .map_err(|e| e.to_string())?;
                }
            }
        }
        RemoteInputEvent::Key { action, code, key } => {
            let dir = if action == "down" {
                Direction::Press
            } else {
                Direction::Release
            };
            if let Some(mapped) = map_key(&code, &key) {
                enigo.key(mapped, dir).map_err(|e| e.to_string())?;
            }
        }
    }

    Ok(())
}

fn move_normalized(enigo: &mut Enigo, x: f64, y: f64) -> Result<(), String> {
    let (w, h) = enigo.main_display().map_err(|e| e.to_string())?;
    let px = (x.clamp(0.0, 1.0) * (w as f64)).round() as i32;
    let py = (y.clamp(0.0, 1.0) * (h as f64)).round() as i32;
    enigo
        .move_mouse(px, py, Coordinate::Abs)
        .map_err(|e| e.to_string())
}

fn map_button(btn: &str) -> Button {
    match btn {
        "right" => Button::Right,
        "middle" => Button::Middle,
        _ => Button::Left,
    }
}

fn map_key(code: &str, key: &str) -> Option<Key> {
    match code {
        "Enter" | "NumpadEnter" => Some(Key::Return),
        "Backspace" => Some(Key::Backspace),
        "Tab" => Some(Key::Tab),
        "Escape" => Some(Key::Escape),
        "Space" => Some(Key::Space),
        "Delete" => Some(Key::Delete),
        "Home" => Some(Key::Home),
        "End" => Some(Key::End),
        "PageUp" => Some(Key::PageUp),
        "PageDown" => Some(Key::PageDown),
        "ArrowUp" => Some(Key::UpArrow),
        "ArrowDown" => Some(Key::DownArrow),
        "ArrowLeft" => Some(Key::LeftArrow),
        "ArrowRight" => Some(Key::RightArrow),
        "ShiftLeft" | "ShiftRight" => Some(Key::Shift),
        "ControlLeft" | "ControlRight" => Some(Key::Control),
        "AltLeft" | "AltRight" => Some(Key::Alt),
        "MetaLeft" | "MetaRight" => Some(Key::Meta),
        "CapsLock" => Some(Key::CapsLock),
        "F1" => Some(Key::F1),
        "F2" => Some(Key::F2),
        "F3" => Some(Key::F3),
        "F4" => Some(Key::F4),
        "F5" => Some(Key::F5),
        "F6" => Some(Key::F6),
        "F7" => Some(Key::F7),
        "F8" => Some(Key::F8),
        "F9" => Some(Key::F9),
        "F10" => Some(Key::F10),
        "F11" => Some(Key::F11),
        "F12" => Some(Key::F12),
        _ => {
            let mut chars = key.chars();
            let ch = chars.next()?;
            if chars.next().is_none() {
                Some(Key::Unicode(ch))
            } else {
                None
            }
        }
    }
}
