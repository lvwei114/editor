import { closeSync, createReadStream, openSync, readSync } from "node:fs";
import { pipeline } from "node:stream/promises";
import { parse } from "csv-parse";
import { parse as parseRecord } from "csv-parse/sync";
import type { CsvSource, TermEntry } from "@/commands/contracts/local-dictionary";
import { lookupCandidates, normalizeHead } from "./lookup";

const recordLimit = 1024 * 1024;

/** 只索引词头和 CSV 原始字节范围，不缓存译文。 */
export async function openCsvIndex(source: CsvSource, file: string) {
  const offsets = new Map<string, number[]>();
  let start = 0;
  let word = -1,
    translation = -1,
    subject = -1,
    definition = -1;
  const official = source === "biology";
  await pipeline(
    createReadStream(file),
    parse({
      bom: true,
      max_record_size: recordLimit,
      on_record(row: string[], info) {
        const end = info.bytes;
        if (word < 0) {
          word = row.indexOf(official ? "英文名稱" : "word");
          translation = row.indexOf(official ? "中文名稱" : "translation");
          if (word < 0 || translation < 0)
            throw new Error(
              official
                ? "请选择含「英文名稱、中文名稱」列的 UTF-8 CSV"
                : "请选择含 word、translation 列的 UTF-8 CSV"
            );
          definition = row.indexOf("definition");
          subject = row.indexOf("學門");
        } else if (row[translation].trim() || (!official && row[definition]?.trim())) {
          const head = normalizeHead(row[word]);
          const keys =
            official && head.includes(";")
              ? new Set([head, ...head.split(/;\s*/).map(normalizeHead)])
              : [head];
          for (const key of keys) {
            if (!key) continue;
            const ranges = offsets.get(key);
            if (ranges) ranges.push(start, end);
            else offsets.set(key, [start, end]);
          }
        }
        start = end;
        return null;
      },
    })
  );
  if (!offsets.size) throw new Error("CSV 中没有可查的词条");
  return (query: string): TermEntry[] | null => {
    for (const candidate of lookupCandidates(query)) {
      const ranges = offsets.get(normalizeHead(candidate));
      if (!ranges) continue;
      const entries: TermEntry[] = [];
      const fd = openSync(file, "r");
      try {
        let total = 0;
        for (let i = 0; i < ranges.length; i += 2) {
          const length = ranges[i + 1] - ranges[i];
          total += length;
          if (total > 4 * recordLimit) throw new Error("匹配的词条过大");
          const bytes = Buffer.alloc(length);
          if (readSync(fd, bytes, 0, length, ranges[i]) !== length)
            throw new Error("词条记录不完整");
          const [row]: string[][] = parseRecord(bytes);
          const text = row[translation].trim() || row[definition].trim();
          entries.push({
            word: row[word].trim(),
            translation: official ? text : text.replace(/\\n/g, "\n"),
            subject: official ? row[subject]?.replace(/<\/?p>/gi, "").trim() : undefined,
          });
        }
      } finally {
        closeSync(fd);
      }
      return entries;
    }
    return null;
  };
}
