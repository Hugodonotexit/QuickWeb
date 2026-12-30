<p align="center"><img src="branding/logo.svg" width="128" alt="QuickWeb logo"></p>
<p align="center"><a href="https://github.com/sponsors/Hugodonotexit"><img src="https://img.shields.io/badge/Donate-GitHub%20Sponsors-0A2268?logo=githubsponsors&logoColor=white" alt="Donate through GitHub Sponsors"></a></p>

# QuickWeb

A web browser for Windows that aims to use less memory and CPU. Version 0.3.5. Based on Chromium 159.0.8154.113.

QuickWeb started from Chromium and now goes its own way: it doesn't follow every Chromium release. Security fixes are brought in, and now and then it moves to a newer base when security needs it.

This repository holds the patches, build scripts and tests. Chromium itself is too large for GitHub, so `setup.cmd` downloads it.

## Install

Download `QuickWebSetup.exe` from the [latest release](https://github.com/Hugodonotexit/QuickWeb/releases/latest) and run it. You can pick the folder and leave out the desktop shortcut. It needs 64-bit Windows 10 or later and installs for your account only, without administrator rights. The installer isn't signed, so Windows may warn about it: choose "More info", then "Run anyway".

QuickWeb updates itself from version 0.0.2 on. It looks for a new release about once a day, downloads it in the background, checks its signature, and installs it the next time you sign in to Windows. To install it sooner, click **Update now** in Settings > About QuickWeb (from version 0.2.1 on): QuickWeb closes, updates and opens again with your tabs. You can turn automatic updates off on the same page. It asks GitHub for the release and sends nothing about you.

You can also update by running a newer installer: it stays in the same folder, keeps your bookmarks and settings, and brings your tabs back if it had to close QuickWeb. Scripts can use `QuickWebSetup.exe --silent`, with `--install-dir="D:\Apps\QuickWeb"` and `--no-desktop-shortcut` if needed.

## What's different

- **Less memory.** At most 5 tabs stay loaded, and you can change that number. The others reload when you return to them. Right-click a tab to keep it always active.
- **Faster downloads.** Each file uses up to 6 connections. You can choose another number, up to 32, and a limit for all downloads together.
- **Ads and trackers are blocked.** You can allow them on any site from the address bar.
- **Warnings about dangerous sites.** Known phishing sites are checked against a list on your PC, so nobody is told which sites you visit.
- **Tab islands.** A page and the tabs opened from its links are grouped automatically.
- **PDF tools.** Highlight, comment, draw and sign, and reorder, delete or merge pages.
- **Sync.** Shares your bookmarks, passwords, settings, extensions and open tabs. Sign in with a [Zetalon account](https://zetalon.com/account/), or use a sync code without any account: then only you have the key, and nobody can recover a lost code.
- **Quick uploads.** When a website asks for a file, your copied picture and recent downloads are offered first.
- **Built-in authenticator.** Shows the codes for two-step verification, from the puzzle button in the toolbar. Scan QR codes, from a web page too, or bring your accounts over from Google Authenticator.
- **Extension store.** A small selection of open-source extensions at [quickweb.zetalon.com/store](https://quickweb.zetalon.com/store/). The Chrome Web Store works too. Developers can [publish theirs](https://dev.zetalon.com/) with a link to GitHub.
- **Import from Chrome, Edge and Opera.** Copies your bookmarks and history.
- **No Google services in the browser.** Google sign-in, Gemini and Lens are gone. Google's websites work as before.
- **Faster on AMD X3D processors.** On those with two groups of cores, the page you are looking at runs on the cores with the larger cache.

**Limits:**

- Netflix, Prime Video and Amazon Music play, but Spotify's web player doesn't. If Amazon Music says the browser isn't supported, click play again.
- The list of dangerous sites is free and made by volunteers. It catches fewer sites than Google's Safe Browsing, which QuickWeb doesn't use.

## Memory and downloads

Measured against an unmodified build with the same compiler settings (one run, 8 sites repeated). QuickWeb's tab limit and ad blocking are on, as they are by default:

| Tabs open | Chromium | QuickWeb |
|---|---|---|
| 1 | 269 MB | 212 MB |
| 10 | 1,068 MB | 475 MB |
| 30 | 2,460 MB | 579 MB |

![Memory with 1, 10 and 30 tabs](docs/memory.png)

Starting with a blank page (median of 6 starts, first 4 seconds):

| | Chromium | QuickWeb |
|---|---|---|
| CPU time | 2.11 s | 1.62 s |
| Memory | 303 MB | 216 MB |

The unmodified build runs Chromium's test experiments, so the difference from the Chrome you download may be smaller.

Downloading a 48 MB file from test servers that limit each connection to 4 MB/s (one run):

| Server | Chromium | QuickWeb |
|---|---|---|
| HTTP/1.1 | 12.0 s | 2.1 s |
| HTTP/2 | 12.0 s | 2.1 s |
| HTTP/3 | 12.0 s | 2.1 s |
| HTTP/3 only | 12.0 s | 2.1 s |
| HTTP/1.1, one connection 10 times slower | 12.0 s | 6.6 s |
| No range support | 12.0 s | 12.0 s |

The extra connections use HTTP/1.1, even if the page and the first connection use HTTP/2. If the first connection used HTTP/3, the others can use it too, which is the only way with a server that offers nothing else.

![Download times on six kinds of server](docs/downloads.png)

This only helps when the server limits each connection. If one connection already fills your line, downloads take about as long as before, or slightly longer.

## File size

Version 0.2.0 is about 10% smaller than 0.1.0, because rarely used code is now compiled for size and some Google parts are gone:

| Size | 0.1.0 | 0.2.0 |
|---|---|---|
| Installer | 129 MB | 115 MB |
| Installed | 439 MB | 403 MB |

## Speed compared with Chrome and Opera

On this PC, QuickWeb scores 9% higher than Chrome in Speedometer and 3% higher in JetStream. **That lead comes from its AMD X3D processor** (see "Faster on AMD X3D processors" above). On other processors, expect about the same speed as Chrome, because both run the same engine: without this feature, the two scored the same. Downloads are faster when a server limits each connection. Starting takes slightly longer than Chrome.

| Test | Chrome | Opera | QuickWeb |
|---|---|---|---|
| Speedometer 3.1 (score, more is better) | 51.9 | 49.0 | 56.7 |
| JetStream 3 (score, more is better) | 408 | 409 | 420 |
| Starting (seconds, less is better) | 0.37 | 0.42 | 0.40 |
| Download at 4 MB/s per connection (seconds, less is better) | 12.0 | 12.0 | 2.1 |

![Speed of Chrome, Opera and QuickWeb in four tests](docs/speed.png)

The download is a 48 MB file from a test server that allows 4 MB/s per connection; Chrome and Opera used one connection and QuickWeb six. Without such a limit, expect no advantage. Going back to a tab that QuickWeb has made inactive means loading it again, which these tests don't cover.

Time to load the front page or an article of 8 websites, in seconds. QuickWeb blocked ads, as it does by default; Chrome and Opera didn't:

| Website | Chrome | Opera | QuickWeb |
|---|---|---|---|
| Wikipedia | 0.90 | 0.88 | 0.90 |
| The Guardian | 0.35 | 0.49 | 0.33 |
| BBC News | 0.62 | 0.54 | 0.48 |
| CNN | 1.33 | 1.28 | 1.34 |
| GitHub | 0.45 | 0.43 | 0.45 |
| MDN | 0.16 | 0.15 | 0.14 |
| The Verge | 1.67 | 1.56 | 1.51 |
| The Independent | 0.89 | 0.79 | 0.41 |

![Time to load 8 websites](docs/pages.png)

The eight times add up to 6.4 s for Chrome, 6.1 s for Opera and 5.6 s for QuickWeb. Don't read much into that: live websites vary a lot from one load to the next, often by more than the differences shown here. About half of the lead over Chrome comes from The Independent, whose times jump between about 0.4 and 1.5 s in every browser. An earlier comparison with version 0.0.2 was a tie.

<details><summary>How this was measured</summary>

- QuickWeb 0.1.0 and Chrome 159.0.8154.113 have the same Chromium version. Opera 142.0.6098.45 uses 159.0.8154.59.
- One PC: Ryzen 9 9950X3D, GeForce RTX 5070 Ti, Windows 11, on 26 December 2026. Slower PCs may show other differences.
- Each browser had its default settings and a new profile for each test, reused between the runs of that test. The browsers took turns, one at a time. Updates of browser components were off.
- The numbers are medians: 5 runs of Speedometer, 3 of JetStream, 12 starts, 2 downloads, and 10 loads of each page after clearing the cache and cookies.
- Starting is the time until a small local page is drawn, with the browser's files already in memory. A first start after a reboot takes longer.
- Everything except starting ran without a visible window. There, all three told websites that they were Chrome 159.
- `bench/compare.mjs` runs these tests.

</details>

## Build

You need Windows 10 or later, about 100 GB of free space on an NTFS drive, at least 16 GB of memory, Git, and Visual Studio 2026 with "Desktop development with C++", ATL/MFC and the Windows 11 SDK 10.0.28000.

```
setup.cmd
build.cmd
```

The path to this folder must not contain spaces. Set `vs2026_install` first if Visual Studio isn't in its default location. The browser is `chromium\src\out\Baseline\quickweb.exe`. `progress.cmd` shows how far a build is.

`installer.cmd` then makes `QuickWebSetup.exe`, which installs QuickWeb for the current Windows user. It isn't signed, so Windows may warn about an unknown publisher. To remove QuickWeb, use Windows Settings.

To publish a release, raise `QUICKWEB_VERSION` in `chrome/app/theme/chromium/BRANDING`, run `installer.cmd` and `node release.mjs`, and upload `QuickWebSetup.exe` and `quickweb-update.txt` to the GitHub release `v<version>`. `release.mjs` signs the update with a key that is kept outside this repository; installed copies refuse anything else. A fork needs its own key (`node release.mjs --new-key`) and its own address in `quickweb_update_service.cc`.

`build.cmd Baseline 8` limits the build to 8 parallel jobs. Allow about 1 GB of memory for each.

## Test

With Node 22 or later, from the `bench` folder:

```
node tabs_test.mjs
node ui_test.mjs
node download_test.mjs
node download_limits_test.mjs
node codec_test.mjs
node encode_test.mjs
node drm_test.mjs
node sync_test.mjs
node sync_account_test.mjs   # needs two test servers, see the file
node import_test.mjs
node ads_test.mjs
node islands_test.mjs
node translate_test.mjs
node warning_test.mjs
node authenticator_logic_test.mjs
node authenticator_test.mjs
node authenticator_attack_test.mjs
node store_test.mjs
node developers_test.mjs
node pdf_tools_test.mjs
node camera_service_test.mjs
node minimize_test.mjs
node hover_test.mjs
node inactive_test.mjs
node background_memory.mjs
node gpu_memory.mjs
node install_test.mjs
node trace_cpu.mjs Baseline https://example.com
node startup_cpu.mjs
node idle_cpu.mjs
node bench.mjs memory
node bench.mjs load
node bench.mjs speedometer
node worker_speed.mjs
node pdf_speed.mjs 5 folder-with-pdfs QuickWeb=Baseline
node compare.mjs speedometer 5 QuickWeb=Baseline "Chrome=C:\Program Files\Google\Chrome\Application\chrome.exe"
```

The HTTP/3 downloads need Python with `aioquic`, given as `PYTHON=path\to\python.exe`. Without it, they are left out.

`node filterlist.mjs new`, from the main folder, downloads the newest lists of ads and trackers for the next build.

`python charts.py` redraws the graphs from the tables above.

## Security

`update.cmd` brings in Google's security fixes for Chromium 159, then rebuilds and tests the browser; `update.cmd check` only looks for them. Google stops fixing version 159 once version 160 replaces it. From then on, each fix has to be brought over by hand until QuickWeb moves to a newer base, so don't rely on QuickWeb for sensitive accounts.

## License

Chromium's [BSD-style license](https://chromium.googlesource.com/chromium/src/+/main/LICENSE) applies to the patches. The lists of ads and trackers are made by the EasyList authors (https://easylist.to/) and are used under the [Creative Commons Attribution-ShareAlike 3.0](https://creativecommons.org/licenses/by-sa/3.0/) licence; `setup.cmd` downloads them, and the build converts them to Chromium's format without the element hiding rules.
