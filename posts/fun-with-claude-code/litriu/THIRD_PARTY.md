# Third-party code and data in litriú

The mod's own code (`hooks/register.tsx`, `hooks/check.ts`, `hooks/grammar.ts`, `types/`, the `.d.ts` files), the setup scripts (`setup.ps1`, `setup.sh`) and the word lists `dict/hiberno.dic` and `dict/english-extra.dic` are MIT, under the repository's [`LICENSE`](../../../LICENSE). Everything below keeps its own licence. Each licence text sits in `dict/licences/`, as the upstream project ships it.

| Component | Files | Licence | Source |
| --- | --- | --- | --- |
| nspell 2.1.5, Titus Wormer | `hooks/nspell/` | MIT (`dict/licences/nspell-MIT.txt`) | [npm](https://www.npmjs.com/package/nspell/v/2.1.5), [GitHub](https://github.com/wooorm/nspell) |
| harper.js 3.2.0, Automattic | `hooks/harper/glue.js`, `hooks/harper/harper_wasm_slim_bg.wasm` | Apache-2.0 (`dict/licences/harper-Apache-2.0.txt`) | [npm](https://www.npmjs.com/package/harper.js/v/3.2.0), [GitHub](https://github.com/Automattic/harper) |

## Changes made to the originals

**nspell.** Converted by hand from CommonJS to ES modules, so the mod can `import` it with no bundler. Its one dependency, `is-buffer`, is replaced with a stub that always answers `false`: the mod hands it strings, never a Node `Buffer`. `hooks/nspell/index.d.ts` is new, covering only what the mod calls. The logic is otherwise as published.

**harper.js.** The `.wasm` binary is unchanged. `hooks/harper/glue.js` is `dist/BinaryModule-DMhzYB6c.js` from the npm package, cut down by hand:

- Everything after the slim wasm-bindgen glue is removed. That part is a URL loader built on a dynamic `import()`, and a hooks module refuses to load a file holding one. The mod compiles the binary itself with `$.wasm.compile` and hands the glue the compiled module.
- Stand-ins for `console` and `performance` are added at the top. A hooks module has no `console`, and its `performance` has only `now`, but the binary imports `console.log`, `console.error`, `performance.mark` and `performance.measure`, and would throw the first time it called one.
- A hooks module has no `FinalizationRegistry`, so the glue's own fallback (no automatic freeing) is the path that runs. The mod frees every object Harper returns by hand, in `hooks/grammar.ts`.

`hooks/harper/glue.d.ts` is new. Harper ships no `NOTICE` file, in the npm package or its repository, so there is none to carry.

## What the setup script fetches

None of the dictionaries is in this repository. `setup.ps1` and `setup.sh` do the same thing, except that only `setup.ps1` builds the tech list so far: download each from its upstream at a pinned version, refuse it unless its SHA-256 matches the one in the script, and write it to `dict/`, which git ignores. Each upstream carries its own licence text alongside the files (the `README_*.txt` in the English and Irish archives, `README_el_GR.txt` in the Greek folder).

| Dictionary | Downloaded from | Written as | Licence |
| --- | --- | --- | --- |
| SCOWL `en_GB-ise` 2026.02.25, Kevin Atkinson, used for Irish English | `hunspell-en_GB-ise-2026.02.25.zip` from the [en-wl/wordlist release](https://github.com/en-wl/wordlist/releases/tag/rel-2026.02.25) | `dict/en_GB-ise.aff`, `dict/en_GB-ise.dic`, unchanged | SCOWL licence for the word list, Geoff Kuenning's BSD-style licence for the affix file |
| Irish `ga_IE` (hunspell-gaeilge 5.1, GaelSpell), Kevin P. Scannell | `hunspell-ga-5.1.zip` from the [kscanne/gaelspell release](https://github.com/kscanne/gaelspell/releases/tag/v5.1) | `dict/ga_IE.aff`, `dict/ga_IE.dic`, unchanged | GPL-2.0-or-later |
| Greek `el_GR` 0.9, Steve Stavropoulos and contributors | `el_GR.aff` and `el_GR.dic` from [LibreOffice dictionaries](https://github.com/LibreOffice/dictionaries/tree/8236765eb34de01083e0554c3ccafa6d8ff1ee18/el_GR) at commit `8236765` | `dict/el_GR.aff`, `dict/el_GR.0.dic` to `dict/el_GR.5.dic` | MPL 1.1 / GPL 2.0 / LGPL 2.1, at your choice |
| cspell dictionaries, Street Side Software: `software-terms` 5.4.11, `fullstack` 3.2.9, `git` 3.1.1, `powershell` 5.0.17, `dotnet` 5.0.15, `typescript` 3.2.3, `node` 5.0.9, `companies` 3.2.14 | The plaintext word lists in each package's `dict/` folder (`softwareTerms.txt`, `software-tools.txt`, `networkingTerms.txt`, `webServices.txt`, `fullstack.txt`, `git-terms.txt`, `powershell.txt`, `dotnet.txt`, `typescript.txt`, `node.txt`, `companies.txt`) from [streetsidesoftware/cspell-dicts](https://github.com/streetsidesoftware/cspell-dicts/tree/498d2b4fe97816860beae66463131fd59be9d133/dictionaries) at commit `498d2b4` | `dict/tech.dic`, filtered | MIT, each package's `LICENSE` |
| Known misspellings, used only to filter the above: cspell's `software-terms/dict/cspell-corrections.yaml`, and crate-ci/typos' `words.csv` as cspell-dicts vendors it in `en-common-misspellings/src/crate-ci/typos/` | The same cspell-dicts commit, `498d2b4` | Nothing: read during setup and discarded | MIT (Street Side Software; crate-ci/typos, "Individual contributors", `LICENSE-MIT` alongside the file) |

The tech list is built, not copied. Every entry check.ts could never ask about is dropped: anything that isn't letters with inner apostrophes, identifiers capitalised past their first letter, and anything under three letters. So is every `!` forbidden word and every `*` or `+` compound fragment, every word SCOWL already accepts, every known misspelling in the two lists above, every American spelling (a cspell word that one of check.ts's transatlantic swaps turns into a SCOWL word), and every one-slip variant (swapped neighbours, a letter doubled or undoubled) of a lowercase SCOWL word of three letters or fewer, along with stuttered first or last letters. What survives is written as a Hunspell `.dic` with its word count on line 1. cspell's `npm` dictionary is left out: its package names include lorem-ipsum spam, which would add Latin words such as "unde" that hide typos of English ones.

The Greek files are changed on the way in. They're re-encoded from ISO 8859-7 to UTF-8, with the affix file's `SET` line changed to match, and the word list is split at line boundaries into six chunks of at most 3.5 MiB, each with its own count line. Claude Code's `$.fs.read` refuses a file over 4 MiB, and the full list is about 19 MB. No word or rule is changed. The English and Irish files are used as upstream ships them.

Every dictionary is data that litriú reads at run time, the way LibreOffice or Firefox reads a Hunspell dictionary. None is compiled or linked into the mod's code, and the mod runs without any of them: a language whose files are missing simply isn't checked.
