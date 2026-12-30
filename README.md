# epub-reader

An offline EPUB reader for PCs and Android, with dictionary definitions displayed beside selected text.

## Open the app

- **PC:** double-click `release/epub-reader.html` in a current Chrome or Edge browser. No installation or local server is needed.
- **Android:** copy `release/epub-reader.apk` to the phone and open it. Android may ask you to allow installation from that source. The APK has no Internet permission.
- **iPhone / iPad:** serve `release/web/` over HTTPS, open it in Safari and use **Add to Home Screen**. Wait for **Ready for offline use** before disconnecting. This is a web app, not an iOS binary. A plain HTTP address on your PC's LAN does not support offline installation; localhost is the development exception.

Use **Open EPUB** to choose a DRM-free book; you can select several EPUB files at once. On PC, dropping an EPUB onto the window also works. The **Library** button at the bottom of the contents panel opens **Books**: Alice’s Adventures in Wonderland, the EPUBs saved in the app, an **On this PC** section in desktop Chrome/Edge where **Choose books folder** lets you pick a folder of EPUB files to list and open them in place (the folder choice is remembered; Chrome may ask to allow access again after a restart), an **On this phone** section in the Android app that lists EPUBs stored on the phone, and **Open EPUB files** to browse for one or more books. On PC, highlight a word or dictionary phrase to look it up. On a phone, tap a word for its definition without opening the phone’s text-selection menu, or press and hold to select a phrase. Tapping either word in a recognized phrasal verb such as “getting up” highlights the whole phrase. The popup shows one brief offline definition chosen using the surrounding sentence. Click or tap the page background (or press **Escape**) to close the popup. On a phone, swipe left or right across the reading area to move to the next or previous chapter; the bottom chevrons still work too.

In the browser and in the Android app, reading starts in full-screen mode: the top bar with the page number and the bottom progress bar stay hidden while you read. Click or tap an empty part of the page — the margins beside the text column, or the blank area below a short chapter — to reveal them, and click or tap the empty space again to hide them. The bars and sidebar glide in and out smoothly (and follow the system’s reduce-motion setting). On wide screens the contents sidebar appears and hides together with the bars; the panel button in the top bar keeps it closed if you prefer. Clicking or tapping a word or paragraph does not reveal the bars, and changing chapter returns to full-screen reading. The Android app also hides the phone’s status bar (network, battery, clock) and navigation buttons; swipe from the screen edge to show them temporarily. On Android, the **Library** panel includes an **On this phone** section that lists EPUB files saved in Downloads, Books, Documents and other folders so they can be opened directly, like a system ebook reader. The first time, Android asks you to allow file access (on Android 11 and newer this is the “All files access” toggle in Settings); the app uses it only to find and read `.epub` files. Phone books are read in place and are not copied into the app’s storage, so progress and bookmarks are kept per file path.

Contents, book search, bookmarks, reading progress, themes, text size, typeface and line spacing are included. Books and imported dictionaries are saved in the current browser profile or Android app. Clearing browser/app data removes them. Keep original EPUBs and dictionary files as backups. The PC reader should stay at the same file location to preserve access to its browser storage.

## Dictionaries

English Wiktionary (snapshot of 1 November 2026) is bundled and works offline from first launch, under CC BY-SA 4.0 with attribution to Wiktionary contributors. The reader chooses one brief definition using the sentence around the word, and common inflected forms such as “went” or “mice” point to their base word. Wiktionary is written by volunteers, so entries vary in depth and some senses, slang or technical terms may be missing. Open **Dictionary** and choose **Import a dictionary** for broader coverage or other languages. The bundled dictionary is split by first letter and decoded only when a lookup needs that letter, so definitions open quickly without loading the whole file into memory.

Supported imports:

- StarDict ZIP containing matching `.ifo`, `.idx` or `.idx.gz`, and `.dict` or `.dict.dz`; optional `.syn` aliases.
- Those StarDict files selected together in the file picker.
- JSON object mapping words to definition strings.
- UTF-8 TSV, one `word<TAB>definition` per line.

Download dictionary files separately, then import them. StarDict is a format supported by GoldenDict; MDX, BGL, 64-bit StarDict offsets and dictionary audio are not supported here. Imported dictionaries take priority over the bundled dictionary and can be disabled or removed.

## Context-aware definitions (optional)

The reader uses nearby words, grammatical clues and related terms to choose a definition offline. For example, ?peeped into the book? means to look furtively, while chicks peeping in a nest are making a sound. These clues can still miss less common uses. In the browser and installed web app, the optional on-device model in **Dictionary ? Context-aware definitions** can also rank senses.

- The model is **not included** in the reader. Choosing **Download · 208 MB** fetches the runtime (about 14 MB) and the model (about 194 MB, quantized Ettin-150m-WSD) from Hugging Face and jsDelivr/unpkg, verifies their SHA-256 checksums, and stores them in the browser’s IndexedDB. Nothing is downloaded until you press that button, and the reader never uploads text or lookups.
- After the one-time download it works offline. The model loads from storage and the definition appears after it makes its choice.
- The panel offers **Enabled / Disabled** (turn it off without deleting the model) and **Remove** (free the storage). The download can be cancelled while it is in progress.
- The model is not bundled on Android. Android and browsers without an active model use the built-in sentence clues.

EPUB input is limited to 100 MB. Dictionary input is limited to 150 MB, with a 200 MB limit for selected ZIP contents. Compressed dictionary data and browser memory limits can impose lower practical limits, especially on older phones. Books use a simplified reading layout; publisher CSS, embedded scripts, audio and video are not retained.

## Compatibility

The Android package declares **Android 5.0 / API 21 and newer**, with no CPU-specific native libraries. The reader requires **Android System WebView 55 or newer** and CSS variable support. An original, never-updated Android 5 WebView will not work correctly. Update WebView before taking an older phone offline.

This minimum is a build target, not a claim of testing on every Android version. Browser tests covered desktop Chrome and phone/tablet layouts at 320, 390 and 768 pixels. Physical Android and iOS devices have not been tested. Very old phones, older iOS versions and devices without a sufficiently recent WebView/browser are not supported universally.

## Build and test

After cloning, install Git LFS and run `git lfs pull` to fetch `data/wiktionary.json`. For the optional HTTPS model test, generate a local test certificate with `openssl req -x509 -newkey rsa:2048 -nodes -days 365 -config test-fixtures/openssl.cnf -keyout test-fixtures/local-key.pem -out test-fixtures/local-cert.pem`.

Requirements: Node.js 18+, Android SDK Platform 35, Build Tools 36.0.0, and the Java runtime bundled with Android Studio.

```powershell
npm install
npm run build       # standalone HTML and installable web files
npm run android     # HTML plus signed APK
npm test            # functional browser tests; local Chrome required
node test-wsd.js    # optional real-model test; needs models/model.int8.onnx
```

`npm run build` embeds the tokenizer files from `models/` (`tokenizer-hf.json`, `model_metadata-hf.json`, `tokenizer_config-hf.json`, `calibration.json`) and compiles ONNX Runtime Web and Hugging Face Tokenizers from `node_modules` into inert base64 blobs in the HTML. The 203 MB model itself is not needed to build and is not bundled; the app downloads it from `https://huggingface.co/andrepaim/Ettin-150m-WSD-wiktionary/resolve/main/onnx/model.int8.onnx` (expected size 203,516,610 bytes, SHA-256 `6BAC203419A0AD43B09B3806C22ABB4870C48ADF21657F3EF2A73A5D8369D6E4`). For `node test-wsd.js`, place that file at `models/model.int8.onnx`; the test serves the reader and the model from a local HTTPS server (certificate in `test-fixtures/`) and runs the real model in Chrome, covering download, IndexedDB storage, offline reload, sense refinement, the toggle and removal. `node tools/package-source.js` writes the source archive (the model and `node_modules` are not included).

`android/build.js` uses the SDK's javac/D8/aapt/zipalign/apksigner tools directly. It uses `ANDROID_HOME`, falling back to `%LOCALAPPDATA%\Android\Sdk`, and finds Java in Android Studio's `jbr` directory. This source tree does not include a Gradle project.

The current APK is signed with **`android/local-signing.p12`**, alias `epub-reader`, local build password `epub-reader-local`. Preserve this key to install future builds over the current app. The key is intentionally excluded from the release source archive; rebuilding from that archive generates a new local key. To update over the published APK, keep your local key, and never publish private signing keys. Other experimental signing files are not used by the current build.

Browser checks cover offline HTML and service-worker operation, selection lookup, bundled Wiktionary lookups and attribution panel, context-aware definitions (the actual Alice passage offline, contrasting senses, and a definition-only popup; `test-wsd.js` covers the real model), EPUB imports, blocking EPUB scripts and remote images, chapter links, saved books/progress, bookmarks, StarDict import priority, search, responsive layouts, and reading regressions (full-screen reading bars hidden until empty space on the page is clicked/tapped, on desktop and phone, with smooth animated reveal; opaque contents drawer; swipe chapter navigation; tap-to-define without native selection; on-demand dictionary shards; the Android “On this phone” books bridge with a mocked local storage bridge; and the PC “On this PC” books folder with a mocked directory picker). APK signatures verify under Android's v1, v2 and v3 schemes.

## SDK repair on this PC

The SDK is at `%LOCALAPPDATA%\Android\Sdk`. Platforms 35 and 37.0 and command-line package metadata were restored; Build Tools 36.0.0 and ADB run successfully. The SDK compiled, packaged and signed this app.

Windows Hypervisor Platform was enabled successfully, with automatic hypervisor startup. After the PC restarted, the emulator's acceleration check returned **WHPX is installed and usable**. To check it again:

```powershell
& "$env:LOCALAPPDATA\Android\Sdk\emulator\emulator.exe" -accel-check
```

New terminals pick up the configured `ANDROID_HOME` and Android tools PATH. Restart Android Studio if it was open during repair. The Android 37 Play Store emulator image was an incomplete download and its installation marker was preserved outside the SDK under `tools/interrupted-android37-image`. The repair uses the smaller Android 5.1/API 22 Google APIs image for an additional test device. This old image includes WebView 39, so it cannot run the reader (WebView 55+ required); update WebView before using the app on that image.

The acceleration log is `tools/emulator-acceleration.log`; the administrator script is `tools/enable-emulator-acceleration.ps1`. Package registration is handled by `tools/repair-sdk-metadata.ps1` using Google's downloaded repository metadata.

`tools/finish-image.ps1` resumes an interrupted system image extraction at the existing byte count, then registers the image and creates `epub-reader-api22`. A file lock prevents simultaneous repairs. Its log is `tools/image-repair.log` and its completion status is `tools/image-repair-status.json`. The active repair runs in a separate Windows process, so a restart of the coding server does not terminate it.

The image extraction and `epub-reader-api22` creation are complete. On this PC the emulator's automatic data-image resize stalled, so the test image was resized manually with the emulator's `resize2fs.exe -f <avd>\userdata-qemu.img 1024M` and `disk.dataPartition.size` set to `1024M`; avoid `-wipe-data` unless you redo that step. `node tools/boot-test.js` runs a bounded boot check, records `tools/emulator-boot-status.json`, and stops its test emulator on port 5580. The check succeeded: **Android 5.1.1 / API 22 booted**, WHPX was operational, and `release/epub-reader.apk` installed and launched. A second run of `node tools/boot-test.js` against the saved test device booted in about 19 seconds and shut down cleanly. Because the stock image has WebView 39 below the app's WebView 55 minimum, the web UI did not render there. Use a current WebView image for UI testing. A restart of Windows itself terminates running processes; the installed image and device remain available afterward.

## Sources and licenses

The app is distributed under GPL-2.0-only; see `LICENSE`. The bundled dictionary is derived from English Wiktionary (https://en.wiktionary.org/), snapshot 2026-11-01, via the xxyzz/wiktionary_stardict StarDict export (release 20261115, https://github.com/xxyzz/wiktionary_stardict); the underlying content is the work of Wiktionary contributors and is licensed CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/). The adaptation is likewise offered under CC BY-SA 4.0. Attribution, modification details and the full license text are in `data/WIKTIONARY-NOTICE.txt` and `data/WIKTIONARY-CC-BY-SA-4.0.txt`; the app's **Dictionary → Dictionary source & licenses** panel shows them and offers a JSON export of the bundled dictionary. Dictionary build notes are in `tools/wikt/SOURCES.md`.

The included Alice text and 1916 Sam’l Gabriel Sons White Rabbit illustration come from Project Gutenberg; the book text in `data/alice.txt` includes its notice and license. Fonts are Source Serif 4, DM Sans and Lora (SIL OFL); Lucide icons are ISC; fflate is MIT. The optional word-sense model is Ettin-150m-WSD-wiktionary by andrepaim (https://huggingface.co/andrepaim/Ettin-150m-WSD-wiktionary), licensed under Apache-2.0 and downloaded only when the reader asks for it; ONNX Runtime Web is MIT and Hugging Face Tokenizers is Apache-2.0. Their notices also appear in the app’s **Dictionary → Dictionary source & licenses** panel. The source files and `package-lock.json` are included for rebuilding.
