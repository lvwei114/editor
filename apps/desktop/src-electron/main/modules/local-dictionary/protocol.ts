import type {
  DictionaryEntry,
  DictionaryFile,
  TermEntry,
} from "@/commands/contracts/local-dictionary";

export type DictionaryPaths = Record<DictionaryFile, string | null>;
export interface WorkerCalls {
  ready: { input: undefined; output: true };
  lookup: { input: string; output: DictionaryEntry | null };
  terms: { input: string; output: TermEntry[] | null };
  audio: { input: string; output: Uint8Array | null };
}
export type WorkerRequest = {
  [K in keyof WorkerCalls]: { kind: K; value: WorkerCalls[K]["input"] };
}[keyof WorkerCalls];
