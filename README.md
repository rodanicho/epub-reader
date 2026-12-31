# EPUB Reader

Read DRM-free EPUB books offline on Android or in a desktop browser. Tap or highlight a word or phrase to see one definition beside the text. The reader uses the surrounding sentence to choose the most likely meaning.

**[Download the Android APK](https://github.com/rodanicho/epub-reader/releases/latest/download/epub-reader.apk)** and open it on your phone to install. Definitions are built in and work offline.

On Android, choose **Allow access** in the library to browse EPUBs already on your phone. Tap a cover to open a book in place, or use **Continue reading** to return to your last book. The reader saves your place in each book automatically.

## How to use it

1. **Show the controls** by tapping or clicking an empty page margin. Tap or click again to hide them.
2. **Open EPUB** shows your library, including books on your phone or PC and the included *Alice’s Adventures in Wonderland*.
3. **Look up a word** by tapping it on your phone or highlighting it on desktop. To select a phrase on your phone, press and hold. Tap or click outside the definition to close it.
4. **Change chapters** by swiping left or right on your phone or using the arrow keys on desktop.

Use the controls to search the book, add bookmarks, or adjust font size and line spacing. The theme switch changes between pure white and black backgrounds with grey accents. Reading progress is saved locally. Keep your original EPUB files as backups.

## Desktop setup

Clone this repository with [Git LFS](https://git-lfs.com/) installed. In the project folder, run `git lfs pull`, `npm ci`, then `npm run build` with Node.js 18 or later. Open `release/epub-reader.html` in Chrome or Edge.

## License and credits

The reader is licensed under [GPL-2.0](LICENSE). The bundled English dictionary is adapted from [Wiktionary contributors](data/WIKTIONARY-NOTICE.txt) under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
