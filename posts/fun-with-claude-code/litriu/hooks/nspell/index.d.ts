// The slice of nspell 2.1.5 the mod uses; the library ships untyped.
export interface NSpell {
  correct(word: string): boolean
  suggest(word: string): string[]
  dictionary(dic: string): NSpell
  personal(dic: string): NSpell
  add(word: string, model?: string): NSpell
  remove(word: string): NSpell
  replacementTable: [string, string][]
  // Every form the dictionary accepts, affixes applied, as keys.
  data: Record<string, unknown>
}

declare function nspell(aff: string, dic?: string): NSpell
export default nspell
