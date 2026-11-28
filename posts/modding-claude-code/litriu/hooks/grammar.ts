import type { EngineInterface } from 'claude-code'

import type { GrammarFix, GrammarSlip, Misspelling, Span } from '../types'
import { maskCode } from './check.js'
import harper, { type Linter } from './harper/glue.js'

// Spelling is nspell's job. Harper's own checker knows American and British but not Irish, so it
// would flag Áine and craic and offer "Cine" and "crack".
const ALWAYS_OFF = ['SpellCheck', 'SplitWords']
// Paths, URLs, @mentions and key=value read as prose to Harper: "thing.ts" becomes a sentence
// starting with a lowercase "ts". Blanked to spaces, so every offset still lines up with the draft.
const NOT_PROSE = /\S*(?:[/\\@#=<>{}|~]|\p{L}\.\p{L})\S*/gu
const KINDS = ['replace', 'remove', 'insert'] as const

let linter: Linter | undefined
let defaults: Record<string, boolean | null> = {}
let last: { text: string; slips: GrammarSlip[] } | undefined

export const grammarReady = () => linter !== undefined

export const ruleExists = (rule: string) => rule in defaults

export const setMuted = (muted: string[]) => {
  if (!linter) return
  const config = { ...defaults }
  for (const rule of [...ALWAYS_OFF, ...muted]) if (rule in config) config[rule] = false
  linter.set_lint_config_from_object(config)
  last = undefined
}

// 20 MB of WebAssembly and a few hundred ms to build the linter: started at session start and
// never awaited there, so the dictionary and the prompt box don't wait on it.
// A declaration, not an arrow: the bundler only follows `$` past an import into one.
export async function startGrammar($: EngineInterface, muted: string[]) {
  const module = await $.wasm.compile('./harper/harper_wasm_slim_bg.wasm')
  await harper.default({ module_or_path: module })
  const built = harper.Linter.new(harper.Dialect.British)
  defaults = built.get_lint_config_as_object()
  linter = built
  setMuted(muted)
  // The first lint costs over 100 ms and every later one a few: paid here, not on a keystroke.
  lintAll('Warm the linter up before anyone types.')
}

// No FinalizationRegistry in a hooks module, so every object Harper hands back is freed here or
// it stays in wasm memory for the rest of the session.
// Harper's own dedup keeps one lint per span, and "their was" at the start of a line kept only
// "capitalise it", losing "there". So it's off, and merge() does the job with more sense.
const lintAll = (text: string): GrammarSlip[] => {
  if (!linter) return []
  const slips: GrammarSlip[] = []
  for (const group of linter.organized_lints(text, harper.Language.Plain, false, undefined, false, false)) {
    const rule = group.group
    for (const lint of group.lints) {
      const span = lint.span()
      const suggestions = lint.suggestions()
      // Some of Harper's word-choice rules count as spelling ("ok" to "okay"): nspell's call, not its.
      if (lint.lint_kind() !== 'Spelling') {
        const fixes: GrammarFix[] = suggestions.map(s => ({ kind: KINDS[s.kind()] ?? 'replace', text: s.get_replacement_text() }))
        slips.push({ start: span.start, end: span.end, rule, rules: [rule], text: lint.get_problem_text(), message: lint.message(), fixes })
      }
      span.free()
      for (const s of suggestions) s.free()
      lint.free()
    }
    group.free()
  }
  return merge(slips)
}

const CAPITAL = 'SentenceCapitalization'
const capitalise = (fix: GrammarFix): GrammarFix =>
  fix.kind === 'replace' ? { ...fix, text: fix.text.charAt(0).toUpperCase() + fix.text.slice(1) } : fix

// A sentence-start capital on a word another rule also wants changed folds into that rule's fixes:
// "their was" offers "There", not "Their" on one row and "there" on another. Whatever else shares a
// span becomes one row, so the band never lists the same words twice.
const merge = (slips: GrammarSlip[]): GrammarSlip[] => {
  const capitals = new Set(slips.filter(s => s.rule === CAPITAL).map(s => s.start))
  const others = slips.filter(s => s.rule !== CAPITAL)
  const kept = slips.filter(s => s.rule !== CAPITAL || !others.some(o => o.start === s.start))
  const rows = new Map<string, GrammarSlip>()
  for (const s of kept) {
    const fixes = s.rule !== CAPITAL && capitals.has(s.start) ? s.fixes.map(capitalise) : s.fixes
    const key = `${s.start}:${s.end}`
    const row = rows.get(key)
    if (row) rows.set(key, { ...row, rules: [...row.rules, s.rule], fixes: [...row.fixes, ...fixes] })
    else rows.set(key, { ...s, fixes })
  }
  return [...rows.values()].map(r => ({ ...r, fixes: dedupe(r.fixes) })).sort((a, b) => a.start - b.start)
}

// Harper offers "there's" twice for "their was", and "They're" once with a trailing space: the band
// would show them as the same button. A fix that is only whitespace (Spaces) keeps its own key.
const dedupe = (fixes: GrammarFix[]) =>
  [...new Map(fixes.map(f => [`${f.kind}:${f.text.trim() || f.text}`, f])).values()]

const prose = (text: string) => maskCode(text).replace(NOT_PROSE, s => ' '.repeat(s.length))

// Blanking leaves a run of spaces where "[Image #1]" or a code span was, and Harper's Spaces rule
// then complains about spaces the mod made. Anything touching a blanked character is the mod's doing.
const touchesMask = (text: string, masked: string, s: GrammarSlip) => {
  for (let i = s.start; i < s.end; i++) if (masked[i] === ' ' && text[i] !== ' ') return true
  return false
}

// Harper's rules look one word ahead: "an" before "bhfuil" is an article to it, "i" before "nGaeilge" a pronoun.
const nearIrish = (text: string, irish: Span[], s: GrammarSlip) =>
  irish.some(r => (r.start < s.end && s.start < r.end) || (r.start >= s.end && text.slice(s.end, r.start).trim() === ''))

// The slip the cursor is still inside is half-typed: "could o" isn't "could of" yet. A slip that
// overlaps a misspelling is left to the spellchecker, whose fix usually makes it go away.
export const grammar = (text: string, cursor: number, misspellings: Misspelling[], irish: Span[] = []): GrammarSlip[] => {
  const masked = prose(text)
  if (last?.text !== masked) last = { text: masked, slips: lintAll(masked) }
  return last.slips.filter(
    s =>
      !(s.start <= cursor && cursor <= s.end) &&
      !misspellings.some(m => m.start < s.end && s.start < m.end) &&
      !nearIrish(text, irish, s) &&
      !touchesMask(text, masked, s),
  )
}

export const applyFix = (text: string, slip: Pick<GrammarSlip, 'start' | 'end'>, fix: GrammarFix) =>
  fix.kind === 'insert'
    ? text.slice(0, slip.end) + fix.text + text.slice(slip.end)
    : text.slice(0, slip.start) + (fix.kind === 'replace' ? fix.text : '') + text.slice(slip.end)

// Whitespace drawn as itself is an invisible button.
export const spacesLabel = (text: string) => (text.length === 1 ? 'one space' : `${text.length} spaces`)

export const fixLabel = (fix: GrammarFix) =>
  fix.kind === 'remove'
    ? 'remove'
    : fix.text.trim() === ''
      ? spacesLabel(fix.text)
      : fix.kind === 'insert'
        ? `+${fix.text}`
        : fix.text.trim()
