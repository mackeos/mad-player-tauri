# Roadmap — mad-player-tauri

| Milestone | Version | Content | Status |
| --- | --- | --- | --- |
| M0 spike | v0.1.0 | Tauri 2 shell, scanner, queue/playlists/M3U, favorites/recents/resume, EQ + visualizer, subtitles (srt→vtt), themes, shortcuts, DnD, stats, Arch package + CI + smoke | shipped |
| M1 core parity | v0.2.0 | MPRIS media keys (mpris-server crate), autoplay next, folder-tree browser, file manager open-in, more codecs verified | next |
| M2 engine | v0.3.0 | Optional libmpv backend via rust libmpv bindings (parity with the Flutter app's hwdec/stream options); range/FTP streaming | planned |
| M3 packaging | v0.4.0 | AUR PKGBUILD from tag, other-distro tarball, Windows build decision | planned |

Decision context: this repo is the M7 "native shell per platform" track —
desktop leaves the Flutter engine behind; the Flutter app remains the
Android shell. Shared conventions (watch-later semantics, M3U formats,
options) stay in sync via the parity table in mad-player-flutter.
