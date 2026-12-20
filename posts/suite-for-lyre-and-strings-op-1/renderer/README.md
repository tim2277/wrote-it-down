# The renderer

One C# file that plays a MIDI file on recordings of a real lyre, with a little human wobble, and puts it in a hall. It's the bare essentials of the tool behind the music in the post: [timwrites.dev/posts/suite-for-lyre-and-strings-op-1](https://timwrites.dev/posts/suite-for-lyre-and-strings-op-1/).

## What you need

- The [.NET SDK](https://dotnet.microsoft.com/download), version 10 or later. There's no project file and nothing to build.
- [ffmpeg](https://ffmpeg.org/) on your `PATH`.
- Git, to fetch the lyre: [Cithara Barbarica](https://github.com/sfzinstruments/cithara-barbarica), 228 MB of recordings, public domain (CC0).
- A MIDI file from the [ABC player](../) in the folder above.

I've only run it on Windows. Nothing in it is meant to be Windows-only.

## Setup

1. Get the lyre, anywhere you like:

```
git clone https://github.com/sfzinstruments/cithara-barbarica
```

2. Open the player, paste in some ABC, and press **Download MIDI**. The scale in the [player's README](../README.md) will do.
3. Run the renderer, with the MIDI file (the player calls a pasted tune `tune.mid`) and the folder you cloned:

```
dotnet run Render-Midi.cs -- tune.mid cithara-barbarica
```

It says how many notes each instrument got, then writes `tune.wav` beside the MIDI file. It also lists the sfz settings it ignored, which is normal.

`%%MIDI program 46` in the ABC is the lyre, and `%%MIDI program 45` is the same lyre with its strings damped. For another instrument, or another [sfz](https://sfzformat.com/) library, add a line to the table at the top of `Render-Midi.cs`. The wobble and the size of the hall are there too.

## What it changes on your machine

It writes one WAV beside each MIDI file, over any file already there with that name. .NET keeps its compiled copy in your temp folder. To undo it all, delete the WAVs and the cloned library.

## Known limits

- **The lyre sounds an octave higher than it's written.** That's how the library maps its strings. Its range is E below middle C to the C above it, as written, and a note outside that is stretched from the nearest string.
- **It's for plucked instruments.** It doesn't loop a recording to hold a note, so a flute or a violin stops when its recording does. It ignores sfz envelopes and filters, and `#define`.
- **A voice that's all rests changes the instruments after it.** abcjs leaves it out of the MIDI file, and every later voice takes its neighbour's instrument. Delete the silent voice, and check the note counts the renderer prints.
- **The loudness is levelled as it goes**, so a quiet opening comes out louder than you wrote it.

The music in the post isn't in this folder, and isn't covered by this repository's licence.
