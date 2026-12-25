<p align="center"><img src="branding/logo.svg" width="128" alt="QuickWeb logo"></p>
<p align="center"><a href="https://github.com/sponsors/Hugodonotexit"><img src="https://img.shields.io/badge/Donate-GitHub%20Sponsors-0A2268?logo=githubsponsors&logoColor=white" alt="Donate through GitHub Sponsors"></a></p>

# QuickWeb

A web browser for Windows that aims to use less memory and CPU. Version 0.0.1. Based on Chromium 159.0.8154.113.

QuickWeb started from Chromium and now goes its own way: it doesn't follow every Chromium release. Security fixes are brought in, and now and then it moves to a newer base when security needs it.

This repository holds the patches, build scripts and tests. Chromium itself is too large for GitHub, so `setup.cmd` downloads it.

## What's different

- **Active tab limit.** At most 5 tabs stay loaded; the least recently used ones become inactive and reload when you return to them. Change it in Settings > Performance > Memory.
- **Tab menu.** Right-click a tab to keep it always active, or to make it inactive now.
- **Memory is really freed.** The processes of closed and inactive tabs end instead of being kept for reuse.
- **Downloads use up to 6 connections,** also on sites with HTTP/2 or HTTP/3. When one finishes early, it takes over half of the largest part left.
- **Interrupted parallel downloads resume correctly.** Chromium's own version, which is off by default on desktop, can damage the file.
- **Less work at startup.** The browser no longer loads Windows' performance counters at every start (about 0.2 s of CPU time), or runs a profiler whose results only Google Chrome uploads.
- **Video encoders are looked up only when a page needs one.** This saved about 0.4 s of CPU time on the news and video sites tested.
- **Less repeated work.** Windows is asked for the monitor setup at most once a second instead of for every frame, and measurements that only Google Chrome uploads are skipped.
- **Its own identity.** Name, version, logo, dark blue look, profile folder and settings are separate from Chrome and Chromium.
- **Sync without an account.** Settings > You and Google creates a sync code; enter it on your other computers to share bookmarks, passwords, settings, extensions and open tabs. Everything except the list of your computers is encrypted before it is sent. Whoever has the code can read the data, and nobody can recover a lost code. Browsing history isn't synced. The server is quickweb.zetalon.com.
- **H.264 and AAC come from Windows.** Most video sites need these formats. QuickWeb contains no decoder or encoder for them: it uses the graphics card, or Windows' own decoder if the card can't play a video. 10-bit H.264, which few sites use, doesn't play. Windows "N" editions need Microsoft's free Media Feature Pack for this.
- **Protected video.** PlayReady, the copy protection in Windows 11, is on if the graphics hardware supports it. Widevine isn't included.
- **No test experiments.** Chromium's field trial testing configuration is off.

Measured against an unmodified build with the same compiler settings (one run, 8 sites repeated):

| Tabs open | Chromium | QuickWeb |
|---|---|---|
| 1 | 293 MB | 205 MB |
| 10 | 988 MB | 501 MB |
| 30 | 2,429 MB | 546 MB |

![Memory with 1, 10 and 30 tabs](docs/memory.png)

Starting with a blank page (median of 6 starts, first 4 seconds):

| | Chromium | QuickWeb |
|---|---|---|
| CPU time | 1.72 s | 1.49 s |
| Memory | 303 MB | 234 MB |

The unmodified build runs Chromium's test experiments, so the difference from the Chrome you download may be smaller.

Downloading a 48 MB file from test servers that limit each connection to 4 MB/s (one run):

| Server | Chromium | QuickWeb |
|---|---|---|
| HTTP/1.1 | 12.0 s | 2.1 s |
| HTTP/2 | 12.0 s | 2.1 s |
| HTTP/3 | 12.0 s | 2.1 s |
| HTTP/3 only | 12.0 s | 12.0 s |
| HTTP/1.1, one connection 10 times slower | 12.0 s | 6.6 s |
| No range support | 12.0 s | 12.0 s |

The extra connections use HTTP/1.1, even if the page and the first connection use HTTP/2 or HTTP/3. That isn't possible with a server that only offers HTTP/3.

![Download times on six kinds of server](docs/downloads.png)

This only helps when the server limits each connection. If one connection already fills your line, downloads take about as long as before, or slightly longer.

## Install

Download `QuickWebSetup.exe` from the [latest release](https://github.com/Hugodonotexit/QuickWeb/releases/latest) and run it. It needs 64-bit Windows 10 or later and installs for your account only, without administrator rights. The installer isn't signed, so Windows may warn about it: choose "More info", then "Run anyway".

## Build

You need Windows 10 or later, about 100 GB of free space on an NTFS drive, at least 16 GB of memory, Git, and Visual Studio 2026 with "Desktop development with C++", ATL/MFC and the Windows 11 SDK 10.0.28000.

```
setup.cmd
build.cmd
```

The path to this folder must not contain spaces. Set `vs2026_install` first if Visual Studio isn't in its default location. The browser is `chromium\src\out\Baseline\quickweb.exe`. `progress.cmd` shows how far a build is.

`installer.cmd` then makes `QuickWebSetup.exe`, which installs QuickWeb for the current Windows user. It isn't signed, so Windows may warn about an unknown publisher. To update, run a newer one; to remove QuickWeb, use Windows Settings.

`build.cmd Baseline 8` limits the build to 8 parallel jobs. Allow about 1 GB of memory for each.

## Test

With Node 22 or later, from the `bench` folder:

```
node tabs_test.mjs
node ui_test.mjs
node download_test.mjs
node codec_test.mjs
node encode_test.mjs
node drm_test.mjs
node sync_test.mjs
node install_test.mjs
node trace_cpu.mjs Baseline https://example.com
node startup_cpu.mjs
node idle_cpu.mjs
node bench.mjs memory
node bench.mjs load
node bench.mjs speedometer
```

The HTTP/3 downloads need Python with `aioquic`, given as `PYTHON=path\to\python.exe`. Without it, they are left out.

`python charts.py` redraws the graphs from the tables above.

## Security

QuickWeb doesn't update itself. `update.cmd` brings in Google's security fixes for Chromium 159, then rebuilds and tests the browser; `update.cmd check` only looks for them. Google stops fixing version 159 once version 160 replaces it. From then on, each fix has to be brought over by hand until QuickWeb moves to a newer base, so don't rely on QuickWeb for sensitive accounts.

## License

Chromium's [BSD-style license](https://chromium.googlesource.com/chromium/src/+/main/LICENSE) applies to the patches.
