// Only what grammar.ts touches. Every object handed back owns wasm memory and must be freed:
// with no FinalizationRegistry in a hooks module, nothing frees it for you.
interface Freeable {
  free(): void
}
export interface Span extends Freeable {
  readonly start: number
  readonly end: number
}
export interface Suggestion extends Freeable {
  kind(): 0 | 1 | 2
  get_replacement_text(): string
}
export interface Lint extends Freeable {
  span(): Span
  lint_kind(): string
  message(): string
  get_problem_text(): string
  suggestions(): Suggestion[]
}
export interface OrganizedGroup extends Freeable {
  readonly group: string
  readonly lints: Lint[]
}
export interface Linter extends Freeable {
  get_lint_config_as_object(): Record<string, boolean | null>
  set_lint_config_from_object(config: Record<string, boolean | null>): void
  organized_lints(
    text: string,
    language: number,
    all_headings: boolean,
    regex_mask: string | undefined,
    dedup: boolean,
    isolate_english: boolean,
  ): OrganizedGroup[]
}
declare const harper: {
  default(init: { module_or_path: WebAssembly.Module }): Promise<unknown>
  Linter: { new: (dialect: number) => Linter }
  Dialect: { British: number }
  Language: { Plain: number }
  SuggestionKind: { Replace: 0; Remove: 1; InsertAfter: 2 }
}
export default harper
