#!/usr/bin/env python3
"""Assemble a valid Arch Linux package (.pkg.tar.zst) for madplayer-tauri
from a cargo release build. Mirrors the packer used by mad-player-flutter:
pkgroot -> .PKGINFO + .MTREE -> zstd tar. Run inside the Arch CI container:
    python3 scripts/pack-tauri-pkg.py --version 0.1.0 --rel 1 \
        --bin src-tauri/target/release/madplayer-tauri --output dist
"""
import argparse
import hashlib
import io
import os
import tarfile
import time

APP = 'madplayer-tauri'


def build_pkginfo(version: str, rel: int, size: int, arch: str) -> str:
    now = int(time.time())
    return (
        f'pkgname = {APP}\n'
        f'pkgver = {version}-{rel}\n'
        f'pkgdesc = MadPlayer desktop media player (Tauri)\n'
        f'url = https://github.com/mackeos/mad-player-tauri\n'
        f'builddate = {now}\n'
        f'packager = Mackeos <29227187+mackeos@users.noreply.github.com>\n'
        f'size = {size}\n'
        f'arch = {arch}\n'
        f'license = MIT\n'
        f'depend = webkit2gtk-4.1\n'
        f'depend = gtk3\n'
        f'depend = glib2\n'
        f'depend = gst-plugins-base\n'
        f'depend = gst-plugins-good\n'
        f'depend = gst-plugins-bad\n'
        f'depend = gst-libav\n'
    )


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--version', required=True)
    ap.add_argument('--rel', type=int, default=1)
    ap.add_argument('--bin', required=True, help='path to the release binary')
    ap.add_argument('--output', required=True)
    ap.add_argument('--arch', default='x86_64')
    args = ap.parse_args()

    if not os.path.isfile(args.bin):
        raise SystemExit(f'binary missing: {args.bin}')

    work = f'pkgroot-{APP}'
    os.system(f'rm -rf {work} && mkdir -p {work}/usr/bin '
              f'{work}/usr/share/applications '
              f'{work}/usr/share/icons/hicolor/32x32/apps '
              f'{work}/usr/share/icons/hicolor/48x48/apps '
              f'{work}/usr/share/icons/hicolor/64x64/apps '
              f'{work}/usr/share/icons/hicolor/256x256/apps '
              f'{work}/usr/share/licenses/{APP}')
    os.system(f'cp {args.bin} {work}/usr/bin/{APP} && chmod 755 {work}/usr/bin/{APP}')
    os.system(f'cp src-tauri/icons/32x32.png {work}/usr/share/icons/hicolor/32x32/apps/{APP}.png')
    os.system(f'cp src-tauri/icons/48x48.png {work}/usr/share/icons/hicolor/48x48/apps/{APP}.png')
    os.system(f'cp src-tauri/icons/64x64.png {work}/usr/share/icons/hicolor/64x64/apps/{APP}.png')
    os.system(f'cp src-tauri/icons/icon.png {work}/usr/share/icons/hicolor/256x256/apps/{APP}.png')
    if os.path.isfile('LICENSE'):
        os.system(f'cp LICENSE {work}/usr/share/licenses/{APP}/LICENSE')
    with open(f'{work}/usr/share/applications/com.mackeos.{APP}.desktop', 'w') as f:
        f.write(
            '[Desktop Entry]\n'
            'Type=Application\n'
            f'Name=MadPlayer\n'
            f'Exec={APP}\n'
            f'Icon={APP}\n'
            'Categories=AudioVideo;Audio;Player;\n'
            'Comment=MadPlayer — Tauri desktop media player\n'
            'Terminal=false\n')

    total = sum(
        os.path.getsize(os.path.join(r, f_))
        for r, _, fs in os.walk(work) for f_ in fs
    )
    pkginfo = build_pkginfo(args.version, args.rel, total, args.arch)

    # .MTREE (gzip-less; pacman accepts plain text MTREE inside the tar)
    mtree = io.StringIO()
    mtree.write('#mtree\n')
    for r, _, fs in os.walk(work):
        for f_ in sorted(fs):
            p = os.path.join(r, f_)
            rel_path = './' + os.path.relpath(p, work)
            data = open(p, 'rb').read()
            sha = hashlib.sha256(data).hexdigest()
            mtree.write(
                f'{rel_path} time={int(os.path.getmtime(p))}.0 '
                f'size={len(data)} sha256digest={sha}\n'
            )

    os.makedirs(args.output, exist_ok=True)
    out = os.path.join(args.output, f'{APP}-{args.version}-{args.rel}-{args.arch}.pkg.tar.zst')
    with tarfile.open(out, 'w') as tar:  # zstd applied right after
        for name, data in (('./.PKGINFO', pkginfo), ('./.MTREE', mtree.getvalue())):
            info = tarfile.TarInfo(name)
            info.size = len(data.encode())
            info.mtime = int(time.time())
            tar.addfile(info, io.BytesIO(data.encode()))
        for r, dirs, fs in os.walk(work):
            dirs.sort()
            for f_ in sorted(fs):
                p = os.path.join(r, f_)
                tar.add(p, arcname='./' + os.path.relpath(p, work))

    # recompress with zstd: prefer the CLI (always present on Arch), fall
    # back to the python zstandard module
    tar_path = out + '.tar'
    os.system(f'mv {out} {tar_path}')
    if os.system(f'zstd -q --rm -3 {tar_path}') == 0:
        os.rename(tar_path + '.zst', out)
    else:
        import zstandard
        raw = open(tar_path, 'rb').read()
        with open(out, 'wb') as fh:
            fh.write(zstandard.ZstdCompressor(level=3).compress(raw))
        os.remove(tar_path)
    sha = hashlib.sha256(open(out, 'rb').read()).hexdigest()
    print(f'PACKED {out} ({os.path.getsize(out) / 1e6:.1f} MB)')
    print(f'SHA256 {sha}')


if __name__ == '__main__':
    main()
