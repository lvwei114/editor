import { closeSync, fstatSync, openSync, readSync, realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { parentPort, workerData } from "node:worker_threads";
import { MDX, MDD } from "js-mdict";
import { entryMarkup } from "../modules/local-dictionary/entry-html";
import { resolveWord } from "../modules/local-dictionary/lookup";
import type { DictionaryPaths, WorkerRequest } from "../modules/local-dictionary/protocol";

function openDictionary<T>(file: string, Parser: new (path: string) => T): T {
  // 库根据头部声明分配缓冲；先从有界文件头拒绝非词典及需要注册码的文件。
  const fd = openSync(file, "r");
  try {
    const size = Buffer.alloc(4);
    const length = readSync(fd, size) === 4 ? size.readUInt32BE() : 0;
    const fileSize = fstatSync(fd).size;
    if (!length || length > 1024 * 1024 || length + 8 > fileSize)
      throw new Error("不是有效的 MDict 文件");
    const bytes = Buffer.alloc(length);
    if (readSync(fd, bytes) !== length) throw new Error("文件头不完整");
    const header = bytes.toString("utf16le");
    const element = Parser === MDX ? "Dictionary" : "Library_Data";
    const encrypted = /\bEncrypted="([^"]*)"/i.exec(header)?.[1] ?? "";
    if (
      !new RegExp(`<${element}\\s`, "i").test(header) ||
      !/\bGeneratedByEngineVersion="2(?:\.0+)?"/i.test(header) ||
      !["", "no", "0", "2"].includes(encrypted.toLowerCase())
    )
      throw new Error("仅支持 MDict 2.0，无加密或仅索引加密（Encrypted=2）");
    // v2 键区头：五个 64 位整数 + 校验和，之后是索引块的压缩标记。
    const info = Buffer.alloc(48);
    if (
      readSync(fd, info, 0, info.length, length + 8) !== info.length ||
      info.readBigUInt64BE(24) + info.readBigUInt64BE(32) > BigInt(fileSize - length - 52) ||
      info.readBigUInt64BE(16) > 64n * 1024n * 1024n
    )
      throw new Error("词典索引损坏或过大");
    if (info.readUInt32LE(44) !== 2)
      throw new Error("不支持此索引压缩格式；请选择 zlib 压缩的 MDict 2.0 词典");
  } finally {
    closeSync(fd);
  }
  return new Parser(file);
}

function readSheet(folder: string, name: string) {
  try {
    const file = realpathSync(join(folder, name));
    if (dirname(file) !== folder || !file.toLowerCase().endsWith(".css")) return "";
    const fd = openSync(file, "r");
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.size > 1024 * 1024) return "";
      const bytes = Buffer.alloc(stat.size);
      return bytes.toString("utf8", 0, readSync(fd, bytes));
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT")
      console.warn("[local-dictionary] CSS", basename(name), error);
    return "";
  }
}

const { mdx, mdd } = workerData as DictionaryPaths;
if (!mdx) throw new Error("未选择词典");
const dictionary = openDictionary(mdx, MDX);
const resources = mdd ? openDictionary(mdd, MDD) : null;
const folder = realpathSync(dirname(mdx));
const words = new Map<string, (typeof dictionary.keywordList)[number]>();
for (const item of dictionary.keywordList) {
  const key = item.keyText.toLowerCase();
  if (item.keyText === key || !words.has(key)) words.set(key, item);
}
const port = parentPort;
if (!port) throw new Error("词典读取需要独立线程");
port.on("message", (request: WorkerRequest) => {
  try {
    if (request.kind === "ready") return port.postMessage({ value: true });
    if (request.kind === "audio") {
      const key = "\\" + request.value.replaceAll("/", "\\").replace(/^\\+/, "");
      const item = resources?.lookupKeyBlockByWord(key);
      const value =
        resources && item && item.recordEndOffset - item.recordStartOffset <= 8 * 1024 * 1024
          ? resources.lookupRecordByKeyBlock(item)
          : null;
      if (value && item && value.byteLength !== item.recordEndOffset - item.recordStartOffset)
        throw new Error("无法读取完整的发音资源");
      return port.postMessage({ value });
    }
    const found = resolveWord(request.value, word => {
      const item = dictionary.lookupKeyBlockByWord(word) ?? words.get(word.toLowerCase());
      if (!item) return null;
      if (item.recordEndOffset - item.recordStartOffset > 2 * 1024 * 1024)
        throw new Error("词条过大");
      const bytes = dictionary.lookupRecordByKeyBlock(item);
      if (bytes.byteLength !== item.recordEndOffset - item.recordStartOffset)
        throw new Error("无法读取完整的词条记录");
      return { word: item.keyText, text: dictionary.meta.decoder.decode(bytes) };
    });
    if (!found) return port.postMessage({ value: null });
    const { html, sheets } = entryMarkup(found.text, !!resources);
    const css = sheets.map(name => readSheet(folder, name)).join("\n");
    port.postMessage({ value: { word: found.word, html, css, hasAudio: !!resources } });
  } catch (error) {
    port.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
});
