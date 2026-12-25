# QuickWeb

A Chromium fork for Windows that aims to use less memory and CPU. Based on Chromium 159.0.8154.113.

This repository holds the patches, build scripts and tests. Chromium itself is too large for GitHub, so `setup.cmd` downloads it.

## What's different

- **Active tab limit.** At most 5 tabs stay loaded; the least recently used ones become inactive and reload when you return to them. Change it in Settings > Performance > Memory.
- **Tab menu.** Right-click a tab to keep it always active, or to make it inactive now.
- **Memory is really freed.** The processes of closed and inactive tabs end instead of being kept for reuse.
- **Downloads use up to 6 connections,** also on HTTP/2 and HTTP/3 sites. When one finishes early, it takes over half of the largest part left.
- **Interrupted parallel downloads resume correctly.** Chromium's own version, which is off by default on desktop, can damage the file.
- **Less work at startup.** The browser no longer loads Windows' performance counters at every start (about 0.2 s of CPU time), or runs a profiler whose results only Google Chrome uploads.
- **Video encoders are looked up only when a page needs one.** This saved about 0.4 s of CPU time on the news and video sites tested.
- **No test experiments.** Chromium's field trial testing configuration is off.

Measured against an unmodified build with the same compiler settings (one run, 8 sites repeated):

| Tabs open | Chromium | QuickWeb |
|---|---|---|
| 1 | 293 MB | 205 MB |
| 10 | 988 MB | 501 MB |
| 30 | 2,429 MB | 546 MB |

Starting with a blank page (median of 6 starts, first 4 seconds):

| | Chromium | QuickWeb |
|---|---|---|
| CPU time | 1.72 s | 1.49 s |
| Memory | 303 MB | 234 MB |

The unmodified build runs Chromium's test experiments, so the difference from the Chrome you download may be smaller.

Downloading a 48 MB file from test servers that limit each connection to 4 MB/s (one run):

| Server | Chromium | QuickWeb |
|---|---|---|
| HTTP/1.1 | 17.7 s | 3.0 s |
| HTTP/2 | 18.1 s | 3.3 s |
| HTTP/1.1, one connection 10 times slower | 17.7 s | 7.5 s |
| No range support | 17.7 s | 18.0 s |

This only helps when the server limits each connection. If one connection already fills your line, downloads take about as long as before, or slightly longer.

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
node download_test.mjs
node encode_test.mjs
node trace_cpu.mjs Baseline https://example.com
node startup_cpu.mjs
node idle_cpu.mjs
node bench.mjs memory
node bench.mjs load
node bench.mjs speedometer
```

## Security

QuickWeb doesn't update itself, so it doesn't get Chromium's security fixes until it is rebuilt on a newer version. Don't rely on it for sensitive accounts.

## License

Chromium's [BSD-style license](https://chromium.googlesource.com/chromium/src/+/main/LICENSE) applies to the patches.
