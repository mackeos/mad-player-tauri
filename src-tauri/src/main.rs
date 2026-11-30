//! MadPlayer Tauri — desktop core.
//!
//! Commands exposed to the webview: library scanning, JSON persistence
//! (settings / playlists / state), M3U import/export, SRT→WebVTT subtitle
//! conversion and app info. Playback itself is webview-native (GStreamer
//! backend of WebKitGTK); this crate owns everything that must outlive or
//! outscale the UI.

use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

const AUDIO_EXT: &[&str] = &[
    "mp3", "flac", "ogg", "oga", "opus", "m4a", "wav", "wma", "aac", "aiff", "alac",
];
const VIDEO_EXT: &[&str] = &[
    "mp4", "mkv", "webm", "avi", "mov", "flv", "wmv", "m4v", "ts", "ogv", "mpg", "mpeg",
];

/// One scanned media file. `kind` is "audio" | "video".
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct TrackMeta {
    pub path: String,
    pub title: String,
    pub folder: String,
    pub kind: String,
    pub ext: String,
    pub size: u64,
}

#[derive(Serialize)]
struct AppInfo {
    version: String,
    config_dir: String,
    audio_exts: Vec<String>,
    video_exts: Vec<String>,
}

fn config_dir() -> Result<PathBuf, String> {
    let base = dirs::config_dir().ok_or_else(|| "no config dir".to_string())?;
    let dir = base.join("madplayer-tauri");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn is_media_ext(ext: &str, video: bool) -> bool {
    let e = ext.to_ascii_lowercase();
    if video {
        VIDEO_EXT.contains(&e.as_str())
    } else {
        AUDIO_EXT.contains(&e.as_str())
    }
}

/// Scan the given roots recursively for media files. Skips hidden dirs and
/// typical junk folders; deterministic order (folder, then title); capped
/// so a filesystem-wild scan cannot balloon the JSON payload.
#[tauri::command]
fn scan_library(paths: Vec<String>) -> Result<Vec<TrackMeta>, String> {
    const MAX_TRACKS: usize = 20_000;
    let skip = BTreeSet::from([
        "node_modules", ".git", "proc", "sys", "dev", "run", "boot", "usr", "etc", "var",
        "lib", "lib64", "bin", "sbin", "opt", "snap", "flatpak",
    ]);
    let mut out: Vec<TrackMeta> = Vec::new();
    for root in &paths {
        let root_path = Path::new(root);
        if !root_path.is_dir() {
            continue;
        }
        for entry in WalkDir::new(root_path)
            .follow_links(false)
            .max_depth(12)
            .into_iter()
            .filter_map(Result::ok)
        {
            if !entry.file_type().is_file() {
                continue;
            }
            let path = entry.path();
            if path
                .components()
                .any(|c| {
                    let s = c.as_os_str().to_string_lossy();
                    s.starts_with('.') || skip.contains(s.as_ref())
                })
            {
                continue;
            }
            let ext = path
                .extension()
                .map(|e| e.to_string_lossy().to_ascii_lowercase())
                .unwrap_or_default();
            let kind = if is_media_ext(&ext, false) {
                "audio"
            } else if is_media_ext(&ext, true) {
                "video"
            } else {
                continue;
            };
            let title = path
                .file_stem()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_default();
            let folder = path
                .parent()
                .and_then(|p| p.file_name())
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_default();
            let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
            out.push(TrackMeta {
                path: path.to_string_lossy().to_string(),
                title,
                folder,
                kind: kind.to_string(),
                ext,
                size,
            });
            if out.len() >= MAX_TRACKS {
                return Ok(out);
            }
        }
    }
    out.sort_by(|a, b| (&a.folder, &a.title).cmp(&(&b.folder, &b.title)));
    Ok(out)
}

/// Load a JSON file from the config dir; `{}` when missing. `name` is
/// restricted to a safe charset to keep it a plain file name.
#[tauri::command]
fn load_json(name: String) -> Result<serde_json::Value, String> {
    if !name
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err(format!("invalid store name: {name}"));
    }
    let path = config_dir()?.join(format!("{name}.json"));
    if !path.exists() {
        return Ok(serde_json::json!({}));
    }
    let text = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    serde_json::from_str(&text).map_err(|e| e.to_string())
}

/// Persist a JSON file (atomic-ish: write temp, then rename over).
#[tauri::command]
fn save_json(name: String, data: serde_json::Value) -> Result<(), String> {
    if !name
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err(format!("invalid store name: {name}"));
    }
    let dir = config_dir()?;
    let path = dir.join(format!("{name}.json"));
    let tmp = dir.join(format!(".{name}.json.tmp"));
    fs::write(&tmp, serde_json::to_vec(&data).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
    Ok(())
}

/// Resolve one playlist line (absolute or relative to the playlist).
fn resolve_line(line: &str, base: &Path) -> Option<String> {
    let trimmed = line.trim();
    if trimmed.is_empty() || trimmed.starts_with('#') {
        return None;
    }
    let p = Path::new(trimmed);
    let full = if p.is_absolute() {
        p.to_path_buf()
    } else {
        base.join(p)
    };
    if full.is_file() {
        Some(full.to_string_lossy().to_string())
    } else {
        None
    }
}

/// Import an M3U/M3U8 playlist, returning absolute paths that exist.
#[tauri::command]
fn m3u_import(m3u_path: String) -> Result<Vec<String>, String> {
    let path = Path::new(&m3u_path);
    if !path.is_file() {
        return Err(format!("not a file: {m3u_path}"));
    }
    let text = fs::read_to_string(path).map_err(|e| e.to_string())?;
    let base = path.parent().unwrap_or(Path::new("/"));
    Ok(text
        .lines()
        .filter_map(|l| resolve_line(l, base))
        .collect())
}

/// Export paths as an M3U playlist (EXTINF titles derived from stems).
#[tauri::command]
fn m3u_export(m3u_path: String, items: Vec<String>) -> Result<(), String> {
    let mut out = String::from("#EXTM3U\n");
    for item in &items {
        let title = Path::new(item)
            .file_stem()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_default();
        out.push_str(&format!("#EXTINF:-1,{title}\n{item}\n"));
    }
    fs::write(&m3u_path, out).map_err(|e| e.to_string())
}

/// Convert one SRT subtitle file to WebVTT text (returned to the UI; it
/// turns it into a blob URL for the <track> element).
#[tauri::command]
fn srt_to_vtt(srt_path: String) -> Result<String, String> {
    let raw = fs::read_to_string(&srt_path).map_err(|e| e.to_string())?;
    let raw = raw.trim_start_matches('\u{feff}');
    let mut out = String::from("WEBVTT\n\n");
    let mut blocks = raw.split("\r\n\r\n").flat_map(|b| b.split("\n\n"));
    for block in blocks {
        let mut lines: Vec<&str> = block.lines().collect();
        // Drop the cue number if present.
        if let Some(first) = lines.first() {
            if first.chars().all(|c| c.is_ascii_digit()) && lines.len() >= 2 {
                lines.remove(0);
            }
        }
        if lines.len() < 2 {
            continue;
        }
        // SRT timestamps use a comma before ms; VTT wants a dot.
        let stamped = lines[0].contains(" --> ");
        if stamped {
            out.push_str(&lines[0].replace(',', "."));
            out.push('\n');
            for l in &lines[1..] {
                out.push_str(l);
                out.push('\n');
            }
            out.push('\n');
        }
    }
    Ok(out)
}

/// Version + config location, shown in Settings.
#[tauri::command]
fn get_app_info() -> Result<AppInfo, String> {
    Ok(AppInfo {
        version: env!("CARGO_PKG_VERSION").to_string(),
        config_dir: config_dir()?.to_string_lossy().to_string(),
        audio_exts: AUDIO_EXT.iter().map(|s| s.to_string()).collect(),
        video_exts: VIDEO_EXT.iter().map(|s| s.to_string()).collect(),
    })
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            scan_library,
            load_json,
            save_json,
            m3u_import,
            m3u_export,
            srt_to_vtt,
            get_app_info
        ])
        .setup(|app| {
            println!("DIAG_TAURI setup-ok version={}", env!("CARGO_PKG_VERSION"));
            // CI smoke path: prove the webview + window come up, then exit.
            if std::env::args().any(|a| a == "--smoke-test") {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(4));
                    println!("DIAG_TAURI smoke-ok");
                    handle.exit(0);
                });
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running madplayer-tauri");
}
