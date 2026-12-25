# QuickWeb

A Chromium fork for Windows that aims to use less memory and CPU. Based on Chromium 159.0.8154.113.

This repository holds the patches, build scripts and tests. Chromium itself is too large for GitHub, so `setup.cmd` downloads it.

## What's different

- **Active tab limit.** At most 5 tabs stay loaded; the least recently used ones become inactive and reload when you return to them. Change it in Settings > Performance > Memory.
- **Tab menu.** Right-click a tab to keep it always active, or to make it inactive now.
- **Memory is really freed.** The processes of closed and inactive tabs end instead of being kept for reuse.
- **No test experiments.** Chromium's field trial testing configuration is off.

Measured against an unmodified build with the same compiler settings (one run, 8 sites repeated):

| Tabs open | Chromium | QuickWeb |
|---|---|---|
| 1 | 293 MB | 205 MB |
| 10 | 988 MB | 501 MB |
| 30 | 2,429 MB | 546 MB |

The unmodified build runs Chromium's test experiments, so the difference from the Chrome you download may be smaller.

## Build

You need Windows 10 or later, about 100 GB of free space on an NTFS drive, at least 16 GB of memory, Git, and Visual Studio 2026 with "Desktop development with C++", ATL/MFC and the Windows 11 SDK 10.0.28000.

```
setup.cmd
build.cmd
```

The path to this folder must not contain spaces. Set `vs2026_install` first if Visual Studio isn't in its default location. The browser is `chromium\src\out\Baseline\chrome.exe`. `progress.cmd` shows how far a build is.

`build.cmd Baseline 8` limits the build to 8 parallel jobs. Allow about 1 GB of memory for each.

## Test

With Node 22 or later, from the `bench` folder:

```
node tabs_test.mjs
node ui_test.mjs
node bench.mjs memory
node bench.mjs load
node bench.mjs speedometer
```

## Security

QuickWeb doesn't update itself, so it doesn't get Chromium's security fixes until it is rebuilt on a newer version. Don't rely on it for sensitive accounts.

## License

Chromium's [BSD-style license](https://chromium.googlesource.com/chromium/src/+/main/LICENSE) applies to the patches.
