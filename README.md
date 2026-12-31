# EPUB Reader

Read DRM-free EPUB books offline on Windows, Linux, and Android. Tap or highlight a word or phrase to see one definition beside the text, chosen with the surrounding sentence. Spelling correction and saved reading progress are built in.

**Download:** [Windows installer](https://github.com/rodanicho/epub-reader/releases/latest/download/epub-reader-windows-setup.exe) · [Windows portable](https://github.com/rodanicho/epub-reader/releases/latest/download/epub-reader-windows-portable.exe) · [Linux AppImage](https://github.com/rodanicho/epub-reader/releases/latest/download/epub-reader-linux-x86_64.AppImage) · [Linux .deb](https://github.com/rodanicho/epub-reader/releases/latest/download/epub-reader-linux-amd64.deb) · [Linux tar.gz](https://github.com/rodanicho/epub-reader/releases/latest/download/epub-reader-linux-x64.tar.gz) · [Android APK](https://github.com/rodanicho/epub-reader/releases/latest/download/epub-reader.apk)

The dictionary is bundled with every app, so definitions work offline. Desktop downloads are 64-bit builds and are not code-signed yet, so Windows SmartScreen may ask you to confirm the app. On Linux, make the AppImage executable (`chmod +x`) and run it (use `--appimage-extract-and-run` if FUSE is unavailable), install the `.deb`, or extract the tarball. On Android, open the APK to install.

## How to use it

1. **Show the controls** by tapping or clicking an empty page margin. Tap or click again to hide them.
2. **Open EPUB** shows your library: saved books, books on this phone or PC, and the included *Alice’s Adventures in Wonderland*.
3. **Look up a word** by tapping it on your phone or highlighting it on desktop. To select a phrase on your phone, press and hold. Tap or click outside the definition to close it.
4. **Change chapters** by swiping left or right on your phone or using the arrow keys on desktop.

On Android, choose **Allow access** in the library to list EPUBs already on your phone; tap a cover to read it. On desktop, **Open EPUB** opens the last book automatically and restores its chapter and scroll position. The controls also search the book, add bookmarks, and adjust text size, typeface, and line spacing. The theme switch changes between pure white and black backgrounds with grey accents. Reading progress is saved locally. Keep your original EPUB files as backups.

## Build from source

Clone with [Git LFS](https://git-lfs.com/) installed, then run `git lfs pull` and `npm ci` with Node.js 22.12 or later. `npm run build` creates `release/epub-reader.html` and the web package; open the HTML file directly in Chrome or Edge. Run `npm run desktop` to launch the desktop window from source. `npm run desktop:win` and `npm run desktop:linux` build the Windows installer/portable app or the Linux AppImage, `.deb`, and tarball on that operating system. `npm run test` checks the browser, PWA, and Android features, and `npm run test:desktop` checks the Electron app. Prebuilt desktop downloads are produced by the included GitHub Actions workflow.

## License and credits

The reader is licensed under [GPL-2.0](LICENSE). The bundled English dictionary is adapted from [Wiktionary contributors](data/WIKTIONARY-NOTICE.txt) under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Electron and other build dependencies are distributed under their own licenses.
