# ABC player

A one-page player for [ABC notation](https://abcnotation.com/), which writes music down as plain text. It draws the sheet music, plays it, and exports WAV, MIDI, PNG and SVG. Sonnet built it so I could hear what Opus was composing. The story is in the post: [timwrites.dev/posts/suite-for-lyre-and-strings-op-1](https://timwrites.dev/posts/suite-for-lyre-and-strings-op-1/).

## What you need

A current browser and an internet connection. There's nothing to install.

## Setup

1. Open `index.html` in your browser.
2. Open an `.abc` file, drop one on the page, or paste some ABC into the box. This is a scale, to start you off:

```
X:1
T:A scale
M:4/4
L:1/4
K:C
%%MIDI program 46
C D E F | G A B c |
```

`%%MIDI program` picks the instrument from the General MIDI list, counting from 0, and 46 is a harp. With several voices, give each its own.

## What it changes on your machine

Nothing, beyond the files you export.

## Known limits

- **It needs the network.** The page loads [abcjs](https://github.com/paulrosen/abcjs) 6.4.4 (MIT) from jsDelivr, and the instrument sounds from abcjs's author's GitHub Pages.
- **The instruments are stock ones.** They're fine for judging a tune, and they aren't what the finished music in the post was played on.
- **`N:` lines are shown above the sheet, not on it.** abcjs draws each one as a single line that never wraps.

The music in the post isn't in this folder, and isn't covered by this repository's licence.
