# MadPlayer — Tauri desktop (M7 native-shell track)

Rust core + WebKitGTK webview UI. Part of the MadPlayer multi-platform
family: **same playback conventions, per-platform shells** (see the stack
evaluation in `mad-player-flutter/docs/M7/01-stack-evaluation.md` for the
decision context).

- **Desktop (this repo)**: Tauri 2 — the UI is web tech, the core is Rust.
  Playback is webview-native (WebKitGTK's GStreamer backend), so no
  media_kit/Flutter-engine glue in the process — the SIGSEGV class that
  plagued the Flutter desktop track is structurally absent here.
- **Mobile**: Flutter app (`mad-player-flutter`) keeps the Android track.

## Features (v0.1.0)

| Area | What you get |
| --- | --- |
| Library | Recursive folder scan (audio + video), folder chips, search, Rescan |
| Playback | HTML5 audio/video through WebKitGTK+GStreamer, seek, volume, speed (1–2×), loop, shuffle |
| Queue | Persistent queue panel, drag-to-reorder, save as playlist |
| Playlists | Create/rename/delete, **M3U import/export** (Rust-side, relative paths resolved) |
| Favorites | Star anything; dedicated view |
| Resume | Watch-later positions saved every 5 s, auto-resume + toast |
| Recents | Newest-first, one click to replay |
| Subtitles | Sibling `.srt` for any video → converted to WebVTT by the Rust core, loaded as a `<track>` |
| Visualizer | WebAudio analyser → live bars (audio playback) |
| Equalizer | 3-band (low/mid/high) + presets Flat/Bass/Vocal/Treble (audio playback) |
| Video extras | PiP button, double-click fullscreen |
| Drag & drop | Drop media files anywhere on the window → queued + played |
| Shortcuts | Space, arrows, N/P/S/L/M/F/Q, `/`, `?` help overlay |
| Settings | Scan folders, theme (dark/light), accent color, default volume/speed, reset stats / resume data |
| Stats | Play counts + listening seconds, shown in the sidebar |
| Themes | Dark and light, five accent colors |

## Data

Everything lives in `~/.config/madplayer-tauri/*.json` (settings,
playlists, state). The exact path is shown in Settings.

## Install (Arch)

```
sudo pacman -U madplayer-tauri-0.1.0-1-x86_64.pkg.tar.zst
```

Requires `webkit2gtk-4.1`, `gst-plugins-good/bad` and `gst-libav` for
codec coverage (declared as package dependencies). Desktop entry + hicolor
icons are installed automatically.

## Build

```
cargo build --release --manifest-path src-tauri/Cargo.toml
python3 scripts/pack-tauri-pkg.py --version 0.1.0 --bin src-tauri/target/release/madplayer-tauri --output dist
```

No Node build step — the UI is plain HTML/CSS/JS in `ui/`, embedded at
compile time. CI builds on an Arch container, installs the package with
`pacman -U`, and smoke-runs the binary under Xvfb on every push.

## Architecture

```
ui/                     index.html + styles.css + app-core.js + app-player.js
src-tauri/src/main.rs   scanner, JSON stores, M3U, SRT→WebVTT, app info
src-tauri/tauri.conf.json  window, asset-protocol scope, bundle config
scripts/pack-tauri-pkg.py  Arch package assembly (PKGINFO/MTREE/zstd)
```

Rust commands: `scan_library`, `load_json`, `save_json`, `m3u_import`,
`m3u_export`, `srt_to_vtt`, `get_app_info`. Media files reach the webview
through Tauri's asset protocol (`convertFileSrc`) with a home/media scope.

## Roadmap

See ROADMAP.md — next stops: libmpv-in-Rust core option (youtube/range
streaming parity with the Flutter app), MPRIS media keys, mpv playback
backend choice, Windows build.
