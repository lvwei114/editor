// node apps/desktop/scripts/build-local-dictionaries.mjs <ecdict.csv> <naer.csv> [output-dir]
import { createReadStream } from "node:fs";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants } from "node:zlib";
import { parse } from "csv-parse";
import { normalizeHead } from "../src-electron/main/modules/local-dictionary/lookup.ts";

const [
  ecdict,
  biology,
  output = fileURLToPath(new URL("../build/dictionaries/", import.meta.url)),
] = process.argv.slice(2);
if (!ecdict || !biology)
  throw new Error("Usage: build-local-dictionaries.mjs <ecdict.csv> <naer.csv> [output-dir]");
const quote = value => (/[\r\n",]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);
const rows = [];
const records = createReadStream(ecdict).pipe(
  parse({
    bom: true,
    columns(header) {
      if (!["word", "translation", "definition"].every(col => header.includes(col)))
        throw new Error("Invalid ECDICT header");
      return header;
    },
    max_record_size: 1024 * 1024,
  })
);
for await (const row of records) {
  const word = row.word.trim();
  const translation = row.translation.trim() || row.definition.trim();
  if (word && translation)
    rows.push({ head: normalizeHead(word), csv: `${quote(word)},${quote(translation)}\n` });
}
if (!rows.length) throw new Error("Empty ECDICT");
rows.sort((a, b) => (a.head < b.head ? -1 : a.head > b.head ? 1 : 0));
const chunks = [],
  directory = [];
let block = [],
  size = 0,
  offset = 0,
  plainSize = Buffer.byteLength("word,translation\n");
function flush() {
  const bytes = brotliCompressSync(block.map(row => row.csv).join(""), {
    params: { [constants.BROTLI_PARAM_QUALITY]: 8 },
  });
  directory.push([block[0].head, offset, bytes.length]);
  chunks.push(bytes);
  offset += bytes.length;
  block = [];
  size = 0;
}
for (const row of rows) {
  // Never split homographs: their original CSV order is significant.
  if (size >= 128 * 1024 && block.at(-1).head !== row.head) flush();
  block.push(row);
  const length = Buffer.byteLength(row.csv);
  plainSize += length;
  size += length;
}
flush();
const index = Buffer.from(JSON.stringify(directory));
const footer = Buffer.alloc(4);
footer.writeUInt32LE(index.length);
const pack = Buffer.concat([...chunks, index, footer]);
await mkdir(output, { recursive: true });
await writeFile(join(output, "ecdict.brpack"), pack);
await copyFile(biology, join(output, "biology.csv"));
console.log(
  `ECDICT: ${rows.length} entries; compact CSV ${plainSize} bytes; ${directory.length} Brotli blocks + index ${pack.length} bytes`
);
