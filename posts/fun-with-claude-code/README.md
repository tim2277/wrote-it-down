# Modding Claude Code: litriú and comhrá

Two Claude Code mods: **litriú**, a spellchecker and grammar checker for the prompt box, and **comhrá**, which draws the conversation as chat bubbles. The story of how they came about is in the post: [timwrites.dev/posts/fun-with-claude-code](https://timwrites.dev/posts/fun-with-claude-code/).

- **litriú** (`litriu/`) underlines misspellings as you type, in Irish English (`-ise`, `colour`, and a word list of Hiberno-English such as `craic` and `eejit`), Irish and Greek. A band above the prompt lists each word with up to three fixes, a **Fix all** button and **+ keep** to add it to your own dictionary. Harper checks grammar on top and lists its finds in the same band, each with a mute button. Code spans, paths, URLs, @mentions and identifiers are left alone. Commands: `/spell-add`, `/spell-remove`, `/grammar-unmute`.
- **comhrá** (`comhra/`) puts your messages in a bubble on the right and Claude's on the left, with the name and the time set into the border, and a small glyph in the gutter beside each tool row. Summaries are dimmed and say they are summaries. The border is drawn as text, so selecting a reply with the mouse copies it too. In fullscreen, `/copy-clean` copies the selection with the borders taken off; anywhere, `/copy` puts the last reply on the clipboard as plain Markdown.

## What you need

- Claude Code with mods, which arrived in 2.1.287. These were built and tested on 2.1.332, on Windows, in Windows Terminal. I haven't pinned an exact minimum version, and litriú leans on newer parts of the API (`$.wasm.compile` for Harper), so if one doesn't load, update first.
- For litriú's one-off dictionary download: PowerShell 7 (`pwsh`) on any platform, or on macOS and Linux a POSIX shell with `curl`, `unzip` and `iconv`. No Node, no npm install: nspell and Harper are in the folder.

## Setup

litriú doesn't ship its English, Irish and Greek dictionaries. A setup script downloads them from upstream at a pinned version, checks each file's SHA-256 and writes them to `litriu/dict/`:

| Dictionary | Upstream | Version | Licence |
| --- | --- | --- | --- |
| English (SCOWL `en_GB-ise`, used as Irish English) | [en-wl/wordlist releases](https://github.com/en-wl/wordlist/releases/tag/rel-2026.02.25) | 2026.02.25 | SCOWL licence; affix file under Geoff Kuenning's BSD-style licence |
| Irish (`ga_IE`, hunspell-gaeilge from GaelSpell) | [kscanne/gaelspell releases](https://github.com/kscanne/gaelspell/releases/tag/v5.1) | 5.1 | GPL-2.0-or-later |
| Greek (`el_GR`) | [LibreOffice dictionaries](https://github.com/LibreOffice/dictionaries/tree/8236765eb34de01083e0554c3ccafa6d8ff1ee18/el_GR), commit `8236765` | 0.9 | MPL 1.1 / GPL 2.0 / LGPL 2.1 |
| Tech terms (filtered from cspell's software, git, PowerShell, .NET, TypeScript, Node and company-name lists; `setup.ps1` only, so far) | [streetsidesoftware/cspell-dicts](https://github.com/streetsidesoftware/cspell-dicts/tree/498d2b4fe97816860beae66463131fd59be9d133/dictionaries), commit `498d2b4` | per package, listed in `litriu/THIRD_PARTY.md` | MIT |

The Greek list arrives in ISO 8859-7; the script re-encodes it to UTF-8 and splits it into six files, because a mod can't read a file over 4 MiB. Without the dictionaries litriú still loads, names the languages it isn't checking, and checks grammar.

To try one for a session, with changes to its files reloading as you save:

1. Clone this repository, or copy `posts/fun-with-claude-code/` out of it.
2. For litriú, run `pwsh ./setup.ps1` or `sh ./setup.sh` in the `litriu` folder. comhrá needs nothing.
3. Run `claude --plugin-dir <path>/litriu`, `claude --plugin-dir <path>/comhra`, or both flags at once.

To install them for good:

1. Clone this repository somewhere it can stay. An install from a folder runs from that folder, not a copy, so moving or deleting it breaks the mod, and editing it changes the mod at the next `/reload-plugins`.
2. For litriú, run `pwsh ./setup.ps1` or `sh ./setup.sh` in the `litriu` folder.
3. Install either or both: `claude plugin install litriu --marketplace <path>/posts/fun-with-claude-code`, and the same with `comhra`. The first one asks to add the folder as a marketplace: answer `y`.

comhrá puts "You" on your own bubbles. To put your name there instead, add `--config name=Aoife` to its install, or for a `--plugin-dir` session add this to `~/.claude/settings.json`:

```json
"pluginConfigs": { "comhra": { "options": { "name": "Aoife" } } }
```

Each `tsconfig.json` extends `.claude-plugin/types/tsconfig.json`, which Claude Code writes into the mod's folder when an interactive session loads it with `--plugin-dir`. Until then your editor won't find the `claude-code` types. That folder carries its own `.gitignore`.

## What it changes on your machine

Nothing outside Claude Code, beyond the dictionaries the setup script writes into `litriu/dict/` (git ignores them). Each mod keeps its saved data in Claude Code's plugin store under `~/.claude/plugins/store/`: litriú your added words and muted grammar rules, comhrá the times of recent messages (the opening of each message is the key, as rows carry no id). To remove them, stop passing `--plugin-dir`, or run `claude plugin uninstall litriu` (and `comhra`) and `claude plugin marketplace remove fun-with-claude-code`. Then delete their files in the store folder and any `pluginConfigs` entry you added.

## Known limits

- **Mods aren't sandboxed.** A mod runs with the same reach as Claude Code itself. Read the code before you install one, these two included.
- **The desktop app draws a subset.** Both mods draw there, but titles sit inside the box rather than on its border, comhrá's gutter glyphs are terminal only, and the app sizes the bubbles itself.
- **Remote Control doesn't show the drawing.** Neither the bubbles nor litriú's band appear on the remote side.
- **Grammar costs about 250 MB of memory.** Harper is 20 MB of WebAssembly and loads behind the spellchecker at every session start. Greek adds about 150 MB, loaded only the first time a Greek letter turns up.
- **Japanese, Chinese and Korean are skipped on purpose.** They don't put spaces between words, so a whole sentence would arrive as one "word" and be flagged.
- **Fix all fixes spelling only.** A grammar rule's first suggestion is wrong too often to apply blind; grammar fixes are a button each.
- **comhrá's times only cover messages from while it was loaded.** Anything older shows no time, rather than the time it happened to be redrawn.

## Licences

The mods' own code, the setup scripts and the Hiberno-English word list `litriu/dict/hiberno.dic` are MIT, with the rest of this repository. litriú also ships third-party code under its own licence, with the full texts in `litriu/dict/licences/` and every change listed in [`litriu/THIRD_PARTY.md`](litriu/THIRD_PARTY.md):

- **nspell 2.1.5** (MIT), converted by hand to ES modules.
- **harper.js 3.2.0** (Apache-2.0). The WebAssembly binary is unchanged; the wasm-bindgen glue was cut down by hand, its dynamic `import()` removed because a mod refuses to load one, and stand-ins added for `console` and `performance`. With no `FinalizationRegistry` in a mod, litriú frees Harper's objects by hand.

The dictionaries aren't redistributed from here: the setup script downloads each from its upstream, under the licences in the table above, and the copy on your machine is yours under those terms. That includes the GPL on the Irish dictionary and the MPL/GPL/LGPL choice on the Greek one. Each is data litriú reads at run time, not code linked into it, and litriú runs without them.
