import { atom, read, update } from 'claude-code'
import type { EngineInterface, PromptDecoration, Register } from 'claude-code'

import type { GrammarFix, GrammarSlip, Lang, Misspelling } from '../types'
import { check, couldBecomeWord, fixAll, forget, forgetForms, langOf, NO_CURSOR, typeahead, type Spellers } from './check.js'
import { applyFix, fixLabel, grammar, grammarReady, ruleExists, setMuted, spacesLabel, startGrammar } from './grammar.js'
import nspell from './nspell/index.js'

const USER_KEY = 'userWords'
const MUTED_KEY = 'grammarMuted'
// No theme key is violet, so a raw colour: it won't follow a theme change, and this one reads on light and dark alike.
const GRAMMAR_COLOUR = '#8b5cf6'
// `$.fs.read` refuses anything over 4 MiB, so the Greek list ships pre-split at line boundaries.
const GREEK_CHUNKS = 6
// Downloaded by the setup script rather than shipped, so a fresh clone has none of them: a language without its files goes unchecked.
const DICTIONARIES: Record<Lang, string[]> = {
  en: ['en_GB-ise.aff', 'en_GB-ise.dic'],
  ga: ['ga_IE.aff', 'ga_IE.dic'],
  el: ['el_GR.aff', ...Array.from({ length: GREEK_CHUNKS }, (_, i) => `el_GR.${i}.dic`)],
}
const LANGUAGE: Record<Lang, string> = { en: 'English', ga: 'Irish', el: 'Greek' }
const misspellings = atom({ plugin: 'litriu', key: 'misspellings' } as const, [] as Misspelling[], { shape: 'litriu-misspellings-1' })
const slips = atom({ plugin: 'litriu', key: 'slips' } as const, [] as GrammarSlip[], { shape: 'litriu-slips-1' })

const spellers: Spellers = {}
let greekLoading: Promise<void> | undefined

const dict = ($: EngineInterface, name: string) => $.fs.read(`${$.plugin.root}/dict/${name}`)

// setup.sh doesn't build the tech list yet, and a missing extra must cost only its own words, not English with it.
const optionalDict = async ($: EngineInterface, name: string) =>
  (await $.fs.exists(`${$.plugin.root}/dict/${name}`)) ? dict($, name) : ''

const absentLanguages = async ($: EngineInterface) => {
  const absent: Lang[] = []
  for (const [lang, files] of Object.entries(DICTIONARIES) as [Lang, string[]][]) {
    const here = await Promise.all(files.map(f => $.fs.exists(`${$.plugin.root}/dict/${f}`)))
    if (!here.every(Boolean)) absent.push(lang)
  }
  return absent
}

const userWords = async ($: EngineInterface) => ((await $.store.get(USER_KEY)) as string[] | undefined) ?? []

const applyUserWords = (words: string[], lang: Lang) => {
  const sp = spellers[lang]
  if (sp) for (const w of words) if (langOf(w) === lang) sp.add(w)
}

// 840 ms and 150 MB for a language typed now and then: loaded the first time Greek turns up, not at every start.
// A chunk per read leaves the engine a breath between parses.
const loadGreek = ($: EngineInterface) =>
  (greekLoading ??= (async () => {
    $.ui.status('📖 loading Greek…')
    const sp = nspell(await dict($, 'el_GR.aff'))
    for (let i = 0; i < GREEK_CHUNKS; i++) sp.dictionary(await dict($, `el_GR.${i}.dic`))
    spellers.el = sp
    applyUserWords(await userWords($), 'el')
    couldBecomeWord(sp, 'α')
    $.ui.status(undefined)
    await recheck($)
  })().catch(err => {
    greekLoading = undefined
    $.ui.status(undefined)
    $.ui.log(`litriu: Greek dictionary failed to load: ${err}`)
  }))

// 600 ms and 80 MB, and Latin script gives no sign of when it's wanted, so unlike Greek it can't wait to be asked:
// it loads behind English at every start, and until it lands an Irish word is simply flagged.
const loadIrish = async ($: EngineInterface) => {
  try {
    const [aff, dic] = await Promise.all([dict($, 'ga_IE.aff'), dict($, 'ga_IE.dic')])
    const sp = nspell(aff, dic)
    couldBecomeWord(sp, 'a')
    spellers.ga = sp
    await recheck($)
  } catch (err) {
    $.ui.log(`litriu: Irish dictionary failed to load: ${err}`)
  }
}

const mutedRules = async ($: EngineInterface) => ((await $.store.get(MUTED_KEY)) as string[] | undefined) ?? []

const loadGrammar = async ($: EngineInterface) => {
  try {
    const t = performance.now()
    await startGrammar($, await mutedRules($))
    $.ui.log(`litriu: grammar checker ready in ${Math.round(performance.now() - t)} ms`, { to: 'debug' })
    await recheck($)
  } catch (err) {
    $.ui.log(`litriu: grammar checker failed to load: ${err}`)
  }
}

type Found = { list: Misspelling[]; found: GrammarSlip[] }

const underline = ({ list, found }: Found): PromptDecoration[] => [
  ...list.map(({ start, end }): PromptDecoration => ({ start, end, underline: true, color: 'error' })),
  ...found.map(({ start, end }): PromptDecoration => ({ start, end, underline: true, color: GRAMMAR_COLOUR })),
]

const run = async ($: EngineInterface, text: string, cursor: number): Promise<Found> => {
  const { list, missing, irish } = check(text, cursor, spellers)
  if (missing.has('el')) void loadGreek($)
  const found = grammarReady() ? grammar(text, cursor, list, irish) : []
  await update($, misspellings, () => list)
  await update($, slips, () => found)
  return { list, found }
}

const recheck = async ($: EngineInterface) => {
  const box = await $.prompt.read()
  await $.prompt.paint({ text: box.text, decorations: underline(await run($, box.text, box.cursor)) })
}

const mute = async ($: EngineInterface, rules: string[]) => {
  const muted = [...new Set([...(await mutedRules($)), ...rules])]
  await $.store.set(MUTED_KEY, muted)
  setMuted(muted)
}

const addWord = async ($: EngineInterface, word: string) => {
  const words = await userWords($)
  if (!words.includes(word)) await $.store.set(USER_KEY, [...words, word])
  spellers[langOf(word)]?.add(word)
  forgetForms(spellers[langOf(word)])
  forget()
}

const removeWord = async ($: EngineInterface, word: string) => {
  const words = await userWords($)
  if (!words.includes(word)) return false
  await $.store.set(USER_KEY, words.filter(w => w !== word))
  spellers[langOf(word)]?.remove(word)
  forgetForms(spellers[langOf(word)])
  forget()
  return true
}

// Letters, apostrophes and hyphens in any script; case is kept, so "Áine" stays a proper noun and "áine" stays wrong.
const ADDABLE = /^\p{L}[\p{L}'’-]*$/u

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const absent = await absentLanguages($)
    if (absent.length) {
      const names = absent.map(l => LANGUAGE[l])
      const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names[0]
      $.ui.log(`litriu: not checking ${list} yet, as the dictionaries aren't downloaded. Run setup.ps1 or setup.sh in ${$.plugin.root}.`)
    }
    if (!absent.includes('en')) {
      const [aff, dic, hiberno, extra, tech] = await Promise.all([
        dict($, 'en_GB-ise.aff'),
        dict($, 'en_GB-ise.dic'),
        dict($, 'hiberno.dic'),
        optionalDict($, 'english-extra.dic'),
        optionalDict($, 'tech.dic'),
      ])
      // Never a second `.dictionary()` on English: it recompiles SCOWL's compound rules from what are by then RegExps,
      // and the empty pattern left behind passes every word, typos included. The tech list's count line would be a word.
      spellers.en = nspell(aff, dic).personal(hiberno).personal(extra).personal(tech.slice(tech.indexOf('\n') + 1))
      applyUserWords(await userWords($), 'en')
      // The typeahead's form list costs a few hundred ms to build: paid here, not on the first typo.
      couldBecomeWord(spellers.en, 'a')
      forget()
    }
    if (!absent.includes('ga')) void loadIrish($)
    // Settled up front, or every Greek keystroke would go looking for files that aren't there.
    if (absent.includes('el')) greekLoading = Promise.resolve()
    void loadGrammar($)
    // Another mod may hold the name: losing a command beats losing the dictionary with it.
    for (const [name, description] of [
      ['spell-add', 'Teach litriú a word it should stop flagging'],
      ['spell-remove', 'Take a word you taught litriú back out'],
      ['grammar-unmute', 'Turn a muted litriu grammar rule back on (no rule: list them; all: every one)'],
    ] as const) {
      await $.command.register({ name, description }).catch(err => $.ui.log(`litriu: /${name} not registered: ${err}`))
    }
    return next(e)
  })

  on('command.run', { command: 'spell-add' }, async ($, e) => {
    const word = e.args.trim()
    if (!ADDABLE.test(word)) return { text: 'One word, letters only: /spell-add craic' }
    await addWord($, word)
    await recheck($)
    return { text: `"${word}" is in your dictionary now.` }
  })

  on('command.run', { command: 'spell-remove' }, async ($, e) => {
    const word = e.args.trim()
    if (!word) return { text: 'Which word? /spell-remove craic' }
    return { text: (await removeWord($, word)) ? `Removed "${word}".` : `"${word}" isn't in your dictionary.` }
  })

  on('command.run', { command: 'grammar-unmute' }, async ($, e) => {
    const rule = e.args.trim()
    const muted = await mutedRules($)
    if (!rule) return { text: muted.length ? `Muted: ${muted.join(', ')}` : 'No grammar rules muted.' }
    const left = rule === 'all' ? [] : muted.filter(r => r !== rule)
    if (left.length === muted.length) return { text: ruleExists(rule) ? `${rule} isn't muted.` : `No grammar rule called ${rule}.` }
    await $.store.set(MUTED_KEY, left)
    setMuted(left)
    await recheck($)
    return { text: rule === 'all' ? 'Every grammar rule is back on.' : `${rule} is back on.` }
  })

  on('prompt.edit', async ($, e, next) => {
    const box = await next(e)
    const found = await run($, box.text, box.cursor)
    return { ...box, decorations: [...(box.decorations ?? []), ...underline(found)] }
  })

  // Text that arrives without a keystroke (up-arrow history, Esc to clear, a button's fill) raises
  // `prompt.change` and no `prompt.edit`, so there's no edit to hang the underlines on: they're painted instead.
  on('prompt.change', async ($, e, next) => {
    const found = await run($, e.text, e.cursor)
    await $.prompt.paint({ text: e.text, decorations: underline(found) })
    return next(e)
  })

  // Asked of the token at the cursor itself: the band's list leaves out the word being typed, so it can't be the source here.
  on('prompt.autocomplete', async ($, e, next) => {
    const hit = typeahead(e.token, spellers)
    if (!hit) return next(e)
    const before = e.token.slice(0, hit.at)
    const after = e.token.slice(hit.at + hit.word.length)
    const own = hit.fixes.map(f => ({ text: before + f + after, label: f, description: `📖 litriú · for ${hit.word}` }))
    return { suggestions: [...(await next(e)).suggestions, ...own] }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const list = await read($, misspellings)
    const found = await read($, slips)
    if ((list.length === 0 && found.length === 0) || e.props.hasSurvey) return next(e)
    const { Box, Button, Text } = $.ui.resolve(e)
    // Every handler checks the draft afresh: the band may have drawn a keystroke ago, and its offsets with it.
    const onFixAll = async () => {
      const { text: draft } = await $.prompt.read()
      const text = fixAll(draft, check(draft, NO_CURSOR, spellers).list)
      await $.prompt.fill({ text, cursor: text.length })
    }
    const onSwap = (word: string, fix: string) => async () => {
      const box = await $.prompt.read()
      const hits = check(box.text, NO_CURSOR, spellers).list.filter(m => m.word === word)
      const text = fixAll(box.text, hits.map(m => ({ ...m, fixes: [fix] })))
      const shift = hits.filter(m => m.end <= box.cursor).length * (fix.length - word.length)
      await $.prompt.fill({ text, cursor: box.cursor + shift })
    }
    const onKeep = (word: string) => () => addWord($, word).then(() => recheck($))
    // One entry per word, however often it's misspelt: the swap fixes every copy.
    const words = [...new Map(list.map(m => [m.word, m])).values()]
    const entries = words.map(m => (
      <Box key={`w:${m.word}`} flexDirection="row" columnGap={1}>
        <Text color="error" strikethrough>{m.word}</Text>
        <Text dimColor>→</Text>
        {m.fixes.length === 0 && <Text dimColor italic>no idea</Text>}
        {m.fixes.map((f, i) => (
          <Button key={`swap:${m.word}:${f}`} plain onPress={onSwap(m.word, f)}>
            <Text color={i === 0 ? 'success' : undefined} bold={i === 0} dimColor={i > 0}>{f}</Text>
          </Button>
        ))}
        <Button key={`keep:${m.word}`} plain onPress={onKeep(m.word)}>
          <Text color="suggestion">+ keep</Text>
        </Button>
      </Box>
    ))
    // Fix all stays spelling only: a grammar rule's first suggestion is a guess far more often than nspell's is.
    const fixAllButton = words.some(m => m.fixes.length > 0) && (
      <Button key="fix-all" plain onPress={onFixAll}>
        <Text color="success" bold>✔️ Fix all</Text>
      </Button>
    )
    // Found again by rule and words, the nearest copy to where the band saw it.
    const onGrammarFix = (slip: GrammarSlip, fix: GrammarFix) => async () => {
      const box = await $.prompt.read()
      const { list: now, irish } = check(box.text, NO_CURSOR, spellers)
      const same = grammar(box.text, NO_CURSOR, now, irish).filter(s => s.rule === slip.rule && s.text === slip.text)
      const hit = same.sort((a, b) => Math.abs(a.start - slip.start) - Math.abs(b.start - slip.start))[0]
      if (!hit) return
      const text = applyFix(box.text, hit, fix)
      await $.prompt.fill({ text, cursor: hit.end <= box.cursor ? box.cursor + text.length - box.text.length : box.cursor })
    }
    const onMute = (rules: string[]) => async () => {
      await mute($, rules)
      await recheck($)
    }
    // One entry per rule and wording, however often it turns up: muting covers every copy, a fix the nearest.
    const slipsByKey = [...new Map(found.map(s => [`${s.rule}:${s.text}`, s])).values()]
    const grammarEntries = slipsByKey.map(s => (
      <Box key={`g:${s.rule}:${s.text}`} flexDirection="row" flexWrap="wrap" columnGap={1}>
        {s.text.trim() === '' ? (
          <Text color={GRAMMAR_COLOUR} italic>{spacesLabel(s.text)}</Text>
        ) : (
          <Text color={GRAMMAR_COLOUR} underline>{s.text}</Text>
        )}
        <Text dimColor>→</Text>
        {s.fixes.slice(0, 3).map((f, i) => (
          <Button key={`gfix:${s.rule}:${s.text}:${i}`} plain onPress={onGrammarFix(s, f)}>
            <Text color={i === 0 ? 'success' : undefined} bold={i === 0} dimColor={i > 0}>{fixLabel(f)}</Text>
          </Button>
        ))}
        <Text dimColor italic>{s.message.replace(/`/g, '')}</Text>
        <Button key={`mute:${s.rules.join('+')}`} plain onPress={onMute(s.rules)}>
          <Text color="suggestion">− mute {s.rules.length > 1 ? `${s.rule} +${s.rules.length - 1}` : s.rule}</Text>
        </Button>
      </Box>
    ))
    const colour = list.length > 0 ? 'error' : GRAMMAR_COLOUR
    const count = [list.length > 0 && `${list.length}`, found.length > 0 && `grammar ${found.length}`].filter(Boolean).join(' · ')
    const title = ` 📖 litriú · ${count} `
    const spellingRow = entries.length > 0 && (
      <Box key="spelling" flexDirection="row" flexWrap="wrap" columnGap={3}>
        {entries}
        {fixAllButton}
      </Box>
    )
    // A frame costs two rows; a band squeezed below three gets the bare line rather than a clipped box.
    if (e.props.maxRows < 3) {
      return (
        <Box flexDirection="row" flexWrap="wrap" columnGap={3}>
          <Text>📖</Text>
          {entries}
          {fixAllButton}
          {grammarEntries}
        </Box>
      )
    }
    // No border row to paint the title onto outside the terminal: the desktop app drew it over the first entry.
    if (e.surface !== 'terminal') {
      return (
        <Box flexDirection="column" alignItems="flex-start">
          <Box borderStyle="round" borderColor={colour} paddingX={1} flexDirection="column">
            <Text color={colour} bold>{title.trim()}</Text>
            {spellingRow}
            {grammarEntries}
          </Box>
        </Box>
      )
    }
    return (
      <Box flexDirection="column" alignItems="flex-start">
        <Box flexDirection="column" minWidth={title.length + 6}>
          <Box borderStyle="round" borderColor={colour} paddingX={1} flexDirection="column">
            {spellingRow}
            {grammarEntries}
          </Box>
          {/* After the bordered Box, or the border paints over it: the same trick as comhra's bubbles. */}
          <Box position="absolute" top={0} left={2}>
            <Text color={colour} bold>{title}</Text>
          </Box>
        </Box>
      </Box>
    )
  })
}
