import { command } from "@tau/rpc";

export type CsvSource = "ecdict" | "biology";
export type DictionarySource = "mdx" | CsvSource;
export type DictionaryFile = DictionarySource | "mdd";
export interface DictionaryStatus {
  /** 仅返回覆盖文件名；CSV 为 null 时使用内置词表，MDict 为 null 时未配置。 */
  files: Record<DictionaryFile, string | null>;
  errors: Partial<Record<DictionarySource, string>>;
}
export interface TermEntry {
  word: string;
  translation: string;
  subject?: string;
}
export type SourceResult<T> =
  | { kind: "unconfigured" | "missing" | "unavailable" }
  | { kind: "found"; entry: T };
export interface DictionaryResult {
  ecdict: SourceResult<TermEntry[]>;
  biology: SourceResult<TermEntry[]>;
  mdx: SourceResult<{ entry: DictionaryEntry; generation: number }>;
}
export interface DictionaryEntry {
  word: string;
  html: string;
  css: string;
  hasAudio: boolean;
}
export const dictionaryCommands = {
  status: command<[], DictionaryStatus>("local-dictionary:status"),
  configure: command<[DictionaryFile, "choose" | "remove"], DictionaryStatus>(
    "local-dictionary:configure"
  ),
  lookup: command<[string], DictionaryResult>("local-dictionary:lookup"),
  audio: command<[number, string], Uint8Array | null>("local-dictionary:audio"),
};
