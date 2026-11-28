export type Lang = 'en' | 'el' | 'ga'

export type Span = { start: number; end: number }

export type Misspelling ={ start: number; end: number; word: string; lang: Lang; fixes: string[] }

export type GrammarFix = { kind: 'replace' | 'remove' | 'insert'; text: string }

// `rules` holds every rule that fired on this span, the first one's message shown; muting the row mutes them all.
export type GrammarSlip = { start: number; end: number; rule: string; rules: string[]; text: string; message: string; fixes: GrammarFix[] }

declare module 'claude-code' {
  interface PluginState {
    litriu: { misspellings: Shaped<Misspelling[]>; slips: Shaped<GrammarSlip[]> }
  }
}
