use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

struct OpenP2pFile {
    path: PathBuf,
    writer: BufWriter<File>,
}

static OPEN_FILES: Mutex<Option<HashMap<String, OpenP2pFile>>> = Mutex::new(None);

fn sanitize_filename(raw: &str) -> String {
    let base = Path::new(raw)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("download.bin");
    let cleaned: String = base
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '\0' => '_',
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        "download.bin".to_string()
    } else {
        trimmed.to_string()
    }
}

fn resolve_downloads_dir() -> PathBuf {
    #[cfg(target_os = "windows")]
    if let Ok(profile) = std::env::var("USERPROFILE") {
        let dl = PathBuf::from(profile).join("Downloads");
        if dl.exists() || fs::create_dir_all(&dl).is_ok() {
            return dl;
        }
    }

    #[cfg(not(target_os = "windows"))]
    if let Ok(home) = std::env::var("HOME") {
        let dl = PathBuf::from(home).join("Downloads");
        if dl.exists() || fs::create_dir_all(&dl).is_ok() {
            return dl;
        }
    }

    std::env::temp_dir()
}

fn unique_target_path(dir: &Path, filename: &str) -> PathBuf {
    let candidate = dir.join(filename);
    if !candidate.exists() {
        return candidate;
    }
    let stem = Path::new(filename)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("download");
    let ext = Path::new(filename)
        .extension()
        .and_then(|s| s.to_str())
        .map(|e| format!(".{e}"))
        .unwrap_or_default();

    for i in 1..10000 {
        let next = dir.join(format!("{stem} ({i}){ext}"));
        if !next.exists() {
            return next;
        }
    }
    dir.join(format!("{stem}_{}{ext}", std::process::id()))
}

#[tauri::command]
pub fn p2p_file_open(transfer_id: String, file_name: String) -> Result<String, String> {
    let dir = resolve_downloads_dir();
    let safe = sanitize_filename(&file_name);
    let path = unique_target_path(&dir, &safe);
    let file = File::create(&path).map_err(|e| format!("Failed to create file: {e}"))?;
    let writer = BufWriter::with_capacity(1024 * 1024, file);

    let mut guard = OPEN_FILES
        .lock()
        .map_err(|_| "P2P file table poisoned".to_string())?;
    let map = guard.get_or_insert_with(HashMap::new);
    map.insert(
        transfer_id,
        OpenP2pFile {
            path: path.clone(),
            writer,
        },
    );

    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
pub fn p2p_file_write(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let transfer_id = request
        .headers()
        .get("x-transfer-id")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| "Missing x-transfer-id header".to_string())?;

    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected raw binary payload".to_string());
    };

    let mut guard = OPEN_FILES
        .lock()
        .map_err(|_| "P2P file table poisoned".to_string())?;
    let Some(map) = guard.as_mut() else {
        return Err("No open P2P transfer".to_string());
    };
    let Some(entry) = map.get_mut(transfer_id) else {
        return Err("Transfer file not open".to_string());
    };
    entry
        .writer
        .write_all(bytes)
        .map_err(|e| format!("Write error: {e}"))
}

#[tauri::command]
pub fn p2p_file_finish(transfer_id: String) -> Result<String, String> {
    let mut guard = OPEN_FILES
        .lock()
        .map_err(|_| "P2P file table poisoned".to_string())?;
    let Some(map) = guard.as_mut() else {
        return Err("No open P2P transfer".to_string());
    };
    let Some(mut entry) = map.remove(&transfer_id) else {
        return Err("Transfer file not open".to_string());
    };
    entry
        .writer
        .flush()
        .map_err(|e| format!("Flush error: {e}"))?;
    Ok(entry.path.to_string_lossy().to_string())
}

#[tauri::command]
pub fn p2p_file_abort(transfer_id: String) -> Result<(), String> {
    let mut guard = OPEN_FILES
        .lock()
        .map_err(|_| "P2P file table poisoned".to_string())?;
    if let Some(map) = guard.as_mut() {
        if let Some(entry) = map.remove(&transfer_id) {
            let path = entry.path.clone();
            drop(entry);
            let _ = fs::remove_file(path);
        }
    }
    Ok(())
}

#[tauri::command]
pub fn p2p_reveal_file(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let _ = std::process::Command::new("explorer")
            .arg(format!("/select,{path}"))
            .spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("open")
            .args(["-R", &path])
            .spawn();
    }
    #[cfg(target_os = "linux")]
    {
        if let Some(parent) = Path::new(&path).parent() {
            let _ = std::process::Command::new("xdg-open").arg(parent).spawn();
        }
    }
    Ok(())
}
