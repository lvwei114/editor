import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { brotliDecompressSync } from "node:zlib";
import { parse } from "csv-parse/sync";
import { lookupCandidates, normalizeHead } from "./lookup";

type Block = [first: string, offset: number, length: number];
const limit = 4 * 1024 * 1024;
function read(fd: number, offset: number, length: number) {
  if (!Number.isSafeInteger(length) || length <= 0 || length > limit)
    throw new Error("无效的词典块长度");
  const bytes = Buffer.alloc(length);
  if (readSync(fd, bytes, 0, length, offset) !== length) throw new Error("词典块不完整");
  return bytes;
}

/** 尾部目录只含每块首词和字节范围；释义只在命中候选块时解压。 */
export function openPackedEcdict(file: string) {
  const fd = openSync(file, "r");
  let blocks: Block[];
  try {
    const end = fstatSync(fd).size - 4;
    const length = read(fd, end, 4).readUInt32LE();
    blocks = JSON.parse(read(fd, end - length, length).toString("utf8"));
    let offset = 0;
    let previous = "";
    for (const [first, start, size] of blocks) {
      if (
        typeof first !== "string" ||
        first <= previous ||
        start !== offset ||
        !Number.isSafeInteger(size) ||
        size <= 0 ||
        size > limit
      )
        throw new Error("无效的内置词典索引");
      previous = first;
      offset += size;
    }
    if (!blocks.length || offset !== end - length) throw new Error("内置词典索引不完整");
  } finally {
    closeSync(fd);
  }
  let cached: Block | undefined;
  let rows: string[][] = [];
  return (query: string) => {
    for (const candidate of lookupCandidates(query)) {
      const key = normalizeHead(candidate);
      let lo = 0,
        hi = blocks.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (blocks[mid][0] <= key) lo = mid + 1;
        else hi = mid;
      }
      const block = blocks[lo - 1];
      if (!block) continue;
      if (block !== cached) {
        const fd = openSync(file, "r");
        try {
          rows = parse(
            brotliDecompressSync(read(fd, block[1], block[2]), { maxOutputLength: limit })
          );
          cached = block;
        } finally {
          closeSync(fd);
        }
      }
      const entries = rows
        .filter(([word]) => normalizeHead(word) === key)
        .map(([word, text]) => ({
          word,
          translation: text.replace(/\\n/g, "\n"),
          subject: undefined,
        }));
      if (entries.length) return entries;
    }
    return null;
  };
}
