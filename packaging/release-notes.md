# Release notes — mad-player-tauri

## v0.1.0 (M0 spike: Tauri shell, feature-packed first release)

First Tauri build of MadPlayer — the M7 native-shell track from the stack
evaluation. Rust core + WebKitGTK webview, **no Flutter engine and no
media_kit glue in the process**: the boot-SIGSEGV class that affected the
Flutter desktop track on the owner's machines is structurally absent here.

Shipped in this first release:

- **Library**: recursive scan of your configured folders (audio + video),
  folder chips, live search, Rescan button.
- **Playback**: HTML5 media through WebKitGTK's GStreamer backend — seek,
  volume, speed (1×–2×), loop modes, shuffle; videos open fullscreen-stage
  with PiP and double-click fullscreen.
- **Queue**: panel with drag-to-reorder and "save as playlist".
- **Playlists**: create/delete, M3U import and export (Rust-side; relative
  paths resolved against the playlist file).
- **Favorites** view, **Recents** with one-click replay.
- **Resume**: watch-later positions saved every 5 s; reopening resumes
  automatically with a toast.
- **Subtitles**: sibling `.srt` files are converted to WebVTT by the Rust
  core and attached to the video automatically.
- **Visualizer + 3-band equalizer** (WebAudio) for audio playback, with
  Flat/Bass/Vocal/Treble presets.
- **Drag & drop** media files onto the window → queued and played.
- **Keyboard shortcuts** (Space, arrows, N/P/S/L/M/F/Q, `/`, `?` overlay).
- **Settings**: scan folders, dark/light theme, five accent colors,
  default volume/speed, reset stats / resume data.
- **Statistics**: play counts + listening seconds.
- **Arch package**: `.pkg.tar.zst` (webkit2gtk-4.1 + GStreamer deps,
  desktop entry, hicolor icons), installed via `pacman -U`; CI installs
  and smoke-runs it under Xvfb on every push.

Data lives in `~/.config/madplayer-tauri/` (shown in Settings).

Known limits (planned next): no MPRIS media keys yet (M1), playback uses
the webview/GStreamer engine — the libmpv backend option (hwdec, FTP/range
streaming parity) is M2. Video codec coverage follows the system's
installed GStreamer plugins.
