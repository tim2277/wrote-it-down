import type { CoreEngineInterface, Register, RenderChildren } from 'claude-code'

const YOU = 'suggestion'
const CLAUDE = 'claude'
const EDIT_TOOLS = new Set(['Edit', 'Write', 'NotebookEdit', 'MultiEdit'])

// Message rows carry neither an id nor a timestamp, so a time is kept against the message's text.
// Two keys, not one: a submit and a reply's first draw can land together, and one would overwrite the other.
const PROMPT_TIMES = 'promptTimes'
const REPLY_TIMES = 'replyTimes'
const REMEMBERED = 200
// A reply is matched by its opening alone, since the rest is still arriving when it is first drawn.
const OPENING = 40

type Stamp = [text: string, at: number]
type Store = Pick<CoreEngineInterface, 'store' | 'clock'>

const stamps = async ($: Store, key: string) => ((await $.store.get(key)) as Stamp[] | undefined) ?? []

const stamp = async ($: Store, key: string, text: string, at: number) => {
  const rest = (await stamps($, key)).filter(([t]) => t !== text)
  await $.store.set(key, [...rest, [text, at]].slice(-REMEMBERED))
}

const timeOf = (list: Stamp[], text: string) => list.find(([t]) => t === text)?.[1]

const clockTime = (ms: number) => {
  const d = new Date(ms)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

const VERBS = ['says', 'reckons', 'answers', 'adds', 'offers', 'figures', 'observes', 'weighs in', 'puts it', 'replies']

// FNV-1a over the opening, so a redraw never changes its mind.
const verbFor = (text: string) => {
  let h = 0x811c9dc5
  for (const ch of text.slice(0, OPENING)) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193)
  return VERBS[(h >>> 0) % VERBS.length] ?? 'says'
}

// `claude-opus-5-5` reads as Opus; an alias such as `opus` is already the family.
const modelName = (id: string) => {
  const family = /^claude-([a-z]+)/i.exec(id)?.[1] ?? id
  return family.charAt(0).toUpperCase() + family.slice(1)
}

// The engine draws a turn's closing block just after `turn.complete`, so a first draw stays live a little past it.
const AFTER_TURN_MS = 10_000
let liveUntil = 0

async function replyTime($: Store, text: string) {
  const opening = text.slice(0, OPENING)
  const known = timeOf(await stamps($, REPLY_TIMES), opening)
  if (known) return known
  const now = await $.clock.now()
  // Outside a turn this is history being redrawn, after a reload perhaps: stamping it now would be a lie.
  if (now > liveUntil) return undefined
  // Mid-stream the opening is still growing, and a key kept now would never match again.
  if (opening.length === OPENING || liveUntil !== Infinity) await stamp($, REPLY_TIMES, opening, now)
  return now
}

// Border, padding and a margin of slack, so a bubble never touches the terminal's edge.
const CHROME = 4

const widthFor = (text: string, title: string, columns: number, share: number) => {
  const longest = Math.max(...text.split('\n').map(line => line.length), 0)
  return Math.max(Math.min(longest + CHROME, Math.floor(columns * share)), title.length + CHROME + 2)
}

// A pipe is required, or a `---` horizontal rule would pass for a one-column table.
const RULE_CELL = /^\s*:?-+:?\s*$/
const isTableRule = (line: string) =>
  line.includes('|') && line.trim().replace(/^\||\|$/g, '').split('|').every(cell => RULE_CELL.test(cell))

// The engine sizes a table to the terminal, not to the Box it sits in, so a bubble any narrower wraps each row.
// A table's bubble is therefore full width with no padding: the border's two cells fit in the engine's own margin.
// A fenced block holding a rule line gets one too, which costs width and breaks nothing.
// A paste keeps its line breaks, so a line wider than the bubble wraps mid-row and box art falls apart: it gets the same.
const sizeFor = (text: string, title: string, columns: number, share: number, pasted = 0) =>
  text.split('\n').some(isTableRule) || pasted + QUOTE + CHROME > Math.floor(columns * share)
    ? { width: columns, padding: 0 }
    : { width: widthFor(text, title, columns, share), padding: 1 }

// The engine wraps a paste in these tags inside the prompt's text and leaves them for its own row to hide; Markdown draws them as written.
const PASTE = /<pasted_content\b[^>\n]*>\r?\n?([\s\S]*?)\r?\n?<\\?\/pasted_content\b[^>\n]*>/g
const PASTE_TAG = /<\\?\/?pasted_content\b[^>\n]*>\r?\n?/g

// Quoted and fenced: Markdown would otherwise join a paste's lines into one paragraph, box-drawn tables and logs included.
// The fence outruns any backtick run inside, or a fence in the paste would close it early.
const quotePaste = (_: string, body: string) => {
  const fence = '`'.repeat(Math.max(3, ...(body.match(/`+/g) ?? []).map(run => run.length + 1)))
  return `\n\n${[fence, ...body.split(/\r?\n/), fence].map(line => `> ${line}`).join('\n')}\n\n`
}

// The blockquote's bar and the gap after it.
const QUOTE = 2

const pastedWidth = (text: string) =>
  Math.max(0, ...[...text.matchAll(PASTE)].flatMap(([, body = '']) => body.split(/\r?\n/).map(line => line.length)))

const showPastes = (text: string) => text.replace(PASTE, quotePaste).replace(PASTE_TAG, '').trim()

type Ui = ReturnType<CoreEngineInterface['ui']['resolve']>

type BubbleProps = { ui: Ui; title: string; color: string; width: number; padding?: number; align: 'flex-start' | 'flex-end'; text: string; dim?: boolean; isTerminal: boolean }

// Terminal: the title is a sibling drawn after the bordered Box, painted onto its top border; as a child it was painted
// first and the border drew over it. Elsewhere there is no border row to paint on (the desktop app drew it over the
// first line of text) and no column count to size by (bubbles ran off the window), so the title is a plain first row
// and the app sizes the box.
const bubble = ({ ui, title, color, width, padding = 1, align, text, dim = false, isTerminal }: BubbleProps) => {
  const { Box, Markdown, Text } = ui
  const label = <Text color={color} bold={!dim} dimColor={dim}>{isTerminal ? ` ${title} ` : title}</Text>
  if (!isTerminal) {
    return (
      <Box flexDirection="column" alignItems={align} marginTop={title ? 1 : 0}>
        <Box borderStyle="round" borderColor={color} borderDimColor={dim} paddingX={1} flexDirection="column">
          {title && label}
          <Markdown text={text} />
        </Box>
      </Box>
    )
  }
  return (
    <Box flexDirection="column" alignItems={align} marginTop={title ? 1 : 0}>
      <Box width={width} flexDirection="column">
        <Box borderStyle="round" borderColor={color} borderDimColor={dim} paddingX={padding} flexDirection="column">
          <Markdown text={text} />
        </Box>
        {title && (
          <Box position="absolute" top={0} left={2}>
            {label}
          </Box>
        )}
      </Box>
    </Box>
  )
}

// A bubble's border is drawn as text, so a mouse selection copies it with the words.
// One bar and one space of padding each side: a table's own │ sits just inside a padding-0 bubble's border.
// The second form is a top or bottom border with the selection starting partway along it.
const BORDER_ROW = /^\s*[╭╰]─.*[╮╯]\s*$|^.*─[╮╯]\s*$/
const stripBubble = (text: string) =>
  text
    .split('\n')
    .filter(line => !BORDER_ROW.test(line))
    .map(line => line.replace(/^\s*│ ?/, '').replace(/ ?│\s*$/, '').trimEnd())
    .join('\n')
    .trim()

export const register: Register = (on, options) => {
  const you = String(options.name ?? 'You')

  on('session.start', async ($, e, next) => {
    await $.command
      .register({ name: 'copy-clean', description: 'Copy the mouse selection without the chat bubble borders' })
      .catch(err => $.ui.log(`comhra: /copy-clean not registered: ${err}`))
    return next(e)
  })

  on('command.run', { command: 'copy-clean' }, async ($, e) => {
    if (!e.presentation.isFullscreen) return { text: 'Selections are only visible to mods in fullscreen. /copy takes the last reply, border-free.' }
    const selected = await $.ui.selection()
    if (!selected?.text.trim()) return { text: 'Nothing selected: highlight some text with the mouse first.' }
    const copied = await $.ui.copy({ text: stripBubble(selected.text) })
    return { text: copied.isCopied ? 'Copied, borders off.' : `Not copied: ${copied.reason}.` }
  })

  // A store hiccup must never cost the person their prompt: the time is decoration, the submit isn't.
  on('prompt.submit', async ($, e, next) => {
    try {
      await stamp($, PROMPT_TIMES, e.text, await $.clock.now())
    } catch (err) {
      $.ui.log(`comhra: prompt time not kept: ${err}`, { to: 'debug' })
    }
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    liveUntil = Infinity
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    liveUntil = (await $.clock.now()) + AFTER_TURN_MS
    return next(e)
  })

  on('ui.render', { component: 'UserMessage' }, async ($, e, next) => {
    // Notifications and other agents' messages keep the engine's row, and ctrl+o keeps the full one.
    const isTyped = e.props.origin.kind === 'composer'
    if (!isTyped || e.props.isExpanded) return next(e)
    const at = timeOf(await stamps($, PROMPT_TIMES), e.props.text)
    const title = at ? `${you} · ${clockTime(at)}` : you
    const text = showPastes(e.props.text)
    const size = sizeFor(text, title, e.viewport?.columns ?? 80, 0.75, pastedWidth(e.props.text))
    return bubble({ ui: $.ui.resolve(e), title, color: YOU, ...size, align: 'flex-end', text, isTerminal: e.surface === 'terminal' })
  })

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    const first = e.props.isFirstOfReply
    // A summary stands in for text the model wrote, so it must never pass for the words themselves. The engine's
    // own " · summary" mark goes with its row, so the bubble carries the mark instead, dimmed, on every summary.
    const isSummary = e.props.isSummary === true
    const at = first ? await replyTime($, e.props.text) : undefined
    const model = first ? modelName(await $.session.model()) : ''
    const time = at ? ` · ${clockTime(at)}` : ''
    const title = isSummary ? `${first ? `${model} · ` : ''}summary${time}` : first ? `${model} ${verbFor(e.props.text)}${time}` : ''
    const size = sizeFor(e.props.text, title, e.viewport?.columns ?? 80, 0.9)
    return bubble({ ui: $.ui.resolve(e), title, color: CLAUDE, ...size, align: 'flex-start', text: e.props.text, dim: isSummary, isTerminal: e.surface === 'terminal' })
  })

  // The gutter glyph is cell arithmetic too, and the desktop app draws tool rows its own way: terminal only.
  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    if (e.surface !== 'terminal') return next(e)
    // Latin-1 only: ✎ and ✗ fell back to emoji in Cascadia and drew a pencil with a question mark.
    const [glyph, color] = e.props.isErrored ? ['×', 'error'] : EDIT_TOOLS.has(e.props.tool) ? ['±', CLAUDE] : ['›', 'subtle']
    return marked($.ui.resolve(e), glyph, color, await next(e))
  })

  // Reads and searches fold into one count line ("Searched for 1 pattern"), which is a group, not a ToolUse.
  on('ui.render', { component: 'ToolGroup' }, async ($, e, next) =>
    e.surface === 'terminal' ? marked($.ui.resolve(e), '›', 'subtle', await next(e)) : next(e))
}

// The engine's row opens with a blank line of its own margin, so a glyph laid beside the row lands on that blank line, above the text.
// Painted into the gutter instead: absolute, one line down, left of the row, which moves nothing and covers nothing of the engine's.
const ROW_MARGIN = 1
const GUTTER = 2

const marked = ({ Box, Text }: Ui, glyph: string, color: string, row: RenderChildren) => (
  <Box flexDirection="column" marginLeft={GUTTER}>
    {row}
    <Box position="absolute" top={ROW_MARGIN} left={-GUTTER}>
      <Text color={color}>{glyph}</Text>
    </Box>
  </Box>
)
