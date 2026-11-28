import type { NSpell } from './nspell/index.js'
import type { Lang, Misspelling, Span } from '../types'

export type Spellers = Partial<Record<Lang, NSpell>>

// For a check made on a button press rather than a keystroke: nothing is mid-typing, so the last word counts too.
export const NO_CURSOR = -1

// Japanese and Chinese have no spaces between words, so a whole sentence arrives as one token: no Hunspell can split it.
const UNCHECKABLE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
const GREEK = /\p{Script=Greek}/u
// Prose only: letters joined by apostrophes or hyphens, wrapped in punctuation. Paths, URLs, @mentions, #refs and numbers fail it and are left alone.
const WORD = /^(?<lead>[\p{Ps}\p{Pi}"'*_]*)(?<core>\p{L}+(?:['’-]\p{L}+)*)[\p{Pe}\p{Pf}\p{Po}"'*_]*$/u
// A fence left open while typing masks to the end, or every line of half-written code would light up.
const CODE = /```[\s\S]*?(?:```|$)|`[^`\n]*`?/g
// Identifiers, not words: anything capitalised past its first letter (`iPhone`, `NSpell`, `TODO`).
const IDENTIFIER = /^.\p{L}*\p{Lu}/u

// With the fadas, so "Siobhan" gets its "á" back in one edit.
const LATIN = [...'abcdefghijklmnopqrstuvwxyzáéíóú']
const ALPHABETS: Record<Lang, string[]> = {
  en: LATIN,
  ga: LATIN,
  el: [...'αβγδεζηθικλμνξοπρστυφχψωάέήίόύώϊϋΐΰς'],
}

// American to Irish, tried before any edit: "color" is a substitution from "colon" but only an insertion from "colour", and Fix all takes the first.
const TRANSATLANTIC: Partial<Record<Lang, [string, string][]>> = {
  en: [['or', 'our'], ['iz', 'is'], ['yz', 'ys'], ['er', 're'], ['og', 'ogue'], ['ense', 'ence'], ['el', 'ell'], ['ment', 'ement']],
}

export const langOf = (word: string): Lang => (GREEK.test(word) ? 'el' : 'en')

const wordIn = (token: string) => {
  const groups = WORD.exec(token)?.groups
  return groups?.core ? { lead: groups.lead ?? '', core: groups.core } : undefined
}

// A digit or a quote mark equals its own upper case, so the test is whether lowercasing changes the letter.
const startsUpper = (w: string) => {
  const first = w.charAt(0)
  return first !== first.toLowerCase()
}

const capitalise = (w: string) => w.charAt(0).toUpperCase() + w.slice(1)

export const matchCase = (original: string, fix: string) => (startsUpper(original) ? capitalise(fix) : fix)

// Hunspell keeps the curly apostrophe out of its word lists; phones and some keyboards type nothing else.
const normalise = (w: string) => w.replace(/’/g, "'")

const memo = new Map<string, boolean>()
export const forget = () => memo.clear()

export const isCorrect = (sp: NSpell, lang: Lang, word: string) => {
  const key = `${lang}:${word}`
  let ok = memo.get(key)
  if (ok === undefined) {
    if (memo.size > 50_000) memo.clear()
    ok = sp.correct(normalise(word))
    memo.set(key, ok)
  }
  return ok
}

function* swapsOf(w: string, from: string, to: string) {
  for (let at = w.indexOf(from); at !== -1; at = w.indexOf(from, at + 1)) yield w.slice(0, at) + to + w.slice(at + from.length)
}

// One edit away, cheapest mistakes first: an American spelling, a swap ("teh"), the dictionary's REP pairs,
// a stray letter, a wrong one, a missing one.
function* editsOf(w: string, sp: NSpell, lang: Lang) {
  const letters = ALPHABETS[lang]
  for (const [from, to] of TRANSATLANTIC[lang] ?? []) yield* swapsOf(w, from, to)
  for (let i = 0; i + 1 < w.length; i++) yield w.slice(0, i) + w.charAt(i + 1) + w.charAt(i) + w.slice(i + 2)
  for (const [from, to] of sp.replacementTable) yield* swapsOf(w, from, to)
  for (let i = 0; i < w.length; i++) yield w.slice(0, i) + w.slice(i + 1)
  for (let i = 0; i < w.length; i++) for (const ch of letters) yield w.slice(0, i) + ch + w.slice(i + 1)
  for (let i = 0; i <= w.length; i++) for (const ch of letters) yield w.slice(0, i) + ch + w.slice(i)
}

// nspell ranks "ten" ahead of "the", so in English its own search only fills what the edits leave.
export const suggest = (sp: NSpell, lang: Lang, word: string, limit = 3): string[] => {
  const w = normalise(word).toLowerCase()
  const found = new Set<string>()
  const isFull = () => found.size >= limit
  // Words the dictionary only knows capitalised are names and abbreviations: offered for "Sean" (Seán), never for "teh" (Th) or "color" (Colo).
  const typedCapital = startsUpper(word)
  // A missing accent is the Greek typo, and several placements are often real words: nspell weighs them better than position does.
  if (lang === 'el') {
    for (const s of sp.suggest(w)) {
      if (isFull()) break
      if (s !== w) found.add(s)
    }
  }
  for (const c of editsOf(w, sp, lang)) {
    if (isFull()) break
    if (!c || c === w) continue
    if (sp.correct(c)) found.add(c)
    else if (typedCapital && sp.correct(capitalise(c))) found.add(capitalise(c))
  }
  // nspell's own search costs Irish 350 ms on a word it can't place, and most of those are English typos anyway.
  if (lang !== 'ga') {
    for (const s of isFull() ? [] : sp.suggest(word)) {
      if (isFull()) break
      if (s.toLowerCase() !== w && (typedCapital || !startsUpper(s))) found.add(s)
    }
  }
  return [...found].map(f => matchCase(word, f))
}

// Irish shares the Latin script, so nothing in a word says which language it's in: both dictionaries answer for it.
// English comes first, so a missing Irish dictionary only ever costs the Irish half.
const dictionaries = (spellers: Spellers, lang: Lang) =>
  (lang === 'en' ? (['en', 'ga'] as const) : [lang]).flatMap(l => {
    const sp = spellers[l]
    return sp ? [{ lang: l, sp }] : []
  })

const known = (spellers: Spellers, lang: Lang, word: string) =>
  dictionaries(spellers, lang).some(d => isCorrect(d.sp, d.lang, word))

// English leads, being what's mostly typed, but Irish keeps the last place when it has anything,
// or an Irish word one letter out would never be offered past a full row of English.
const fixesFor = (spellers: Spellers, lang: Lang, word: string, limit = 3) => {
  const [own = [], irish = []] = dictionaries(spellers, lang).map(d => suggest(d.sp, d.lang, word, limit))
  const lead = irish.length ? own.slice(0, limit - 1) : own
  return [...new Set([...lead, ...irish, ...own])].slice(0, limit)
}

// Every accepted form, lowercased and sorted, so "could this still become a word?" is a binary search.
// Built on first use and dropped when the word list changes; Greek's 828k forms take about a second, once.
const forms = new WeakMap<NSpell, string[]>()
export const forgetForms = (sp: NSpell | undefined) => sp && forms.delete(sp)

const firstAtOrAfter = (sorted: string[], key: string) => {
  // Holds throughout: everything at or below `below` sorts before `key`, and nothing from `atOrAfter` on does.
  let below = -1
  let atOrAfter = sorted.length
  while (atOrAfter - below > 1) {
    const mid = Math.floor((below + atOrAfter) / 2)
    if ((sorted[mid] ?? '') < key) below = mid
    else atOrAfter = mid
  }
  return atOrAfter
}

export const couldBecomeWord = (sp: NSpell, fragment: string) => {
  let sorted = forms.get(sp)
  if (!sorted) {
    sorted = Object.keys(sp.data).map(w => w.toLowerCase()).sort()
    forms.set(sp, sorted)
  }
  const prefix = normalise(fragment).toLowerCase()
  return sorted[firstAtOrAfter(sorted, prefix)]?.startsWith(prefix) ?? false
}

export type Typeahead = { word: string; at: number; lang: Lang; fixes: string[] }

// The word being typed, once it has gone wrong: unknown, and no longer the start of anything the dictionary knows.
// While "scrol" could still become "scroll" it stays quiet; at "scroli" it speaks up.
export const typeahead = (token: string, spellers: Spellers): Typeahead | undefined => {
  if (UNCHECKABLE.test(token)) return undefined
  const found = wordIn(token)
  if (!found) return undefined
  // Only the last part of "well-knwo" is still being typed.
  const word = found.core.split('-').at(-1) ?? ''
  if ([...word].length < 2 || IDENTIFIER.test(word)) return undefined
  const lang = langOf(word)
  const ds = dictionaries(spellers, lang)
  // As in `check`: with English missing, Irish alone would offer its own words for every English one.
  if (!spellers[lang] || ds.some(d => isCorrect(d.sp, d.lang, word) || couldBecomeWord(d.sp, word))) return undefined
  const fixes = fixesFor(spellers, lang, word)
  return fixes.length ? { word, at: found.lead.length + found.core.length - word.length, lang, fixes } : undefined
}

export type CheckResult = { list: Misspelling[]; missing: Set<Lang>; irish: Span[] }

// Known to Irish and not to English. Checked before the length and identifier skips, since "i" and "nGaeilge" count.
const irishOnly = (spellers: Spellers, word: string) =>
  !!spellers.ga && !!spellers.en && isCorrect(spellers.ga, 'ga', word) && !isCorrect(spellers.en, 'en', word)

// Blanked to spaces rather than cut, so every offset still lines up with the draft.
export const maskCode = (text: string) => text.replace(CODE, s => ' '.repeat(s.length))

// Every misspelt word in the draft except the one still under the cursor, which hasn't been finished yet.
// `missing` names a language the draft needs whose dictionary isn't loaded, so the caller can fetch it and check again.
// `irish` marks the words grammar should keep out of: Harper reads "an bhfuil" as an English article.
export const check = (text: string, cursor: number, spellers: Spellers): CheckResult => {
  const list: Misspelling[] = []
  const missing = new Set<Lang>()
  const irish: Span[] = []
  for (const token of maskCode(text).matchAll(/\S+/g)) {
    if (UNCHECKABLE.test(token[0])) continue
    const found = wordIn(token[0])
    if (!found) continue
    const { lead, core } = found
    let offset = (token.index ?? 0) + lead.length
    if (core.split('-').some(p => irishOnly(spellers, p))) irish.push({ start: offset, end: offset + core.length })
    // Each half of "well-known" is checked as its own word.
    for (const part of core.split('-')) {
      const start = offset
      const end = start + part.length
      offset = end + 1
      if ([...part].length < 2 || IDENTIFIER.test(part) || end === cursor) continue
      const lang = langOf(part)
      if (!spellers[lang]) {
        missing.add(lang)
        continue
      }
      if (known(spellers, lang, part)) continue
      list.push({ start, end, word: part, lang, fixes: fixesFor(spellers, lang, part) })
    }
  }
  return { list, missing, irish }
}

// Left to right, copying the text between misspellings, so no fix shifts the offsets of one still to come.
export const fixAll = (text: string, list: Misspelling[]) => {
  let out = ''
  let from = 0
  for (const m of [...list].sort((a, b) => a.start - b.start)) {
    const fix = m.fixes[0]
    if (fix === undefined) continue
    out += text.slice(from, m.start) + fix
    from = m.end
  }
  return out + text.slice(from)
}
