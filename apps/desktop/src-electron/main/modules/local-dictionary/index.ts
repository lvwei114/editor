import { app, BrowserWindow, dialog, type WebContents } from "electron";
import { readFile, rename, stat, writeFile } from "node:fs/promises";
import { basename, extname, isAbsolute, join } from "node:path";
import { Worker } from "node:worker_threads";
import type { CommandEvent } from "@tau/rpc";
import {
  dictionaryCommands,
  type CsvSource,
  type DictionaryFile,
  type DictionarySource,
  type DictionaryStatus,
  type SourceResult,
} from "@/commands/contracts/local-dictionary";
import type { DictionaryPaths, WorkerCalls } from "./protocol";

const configFile = () => join(app.getPath("userData"), "local-dictionary.json");
let paths: DictionaryPaths | undefined;
let generation = 0;
const sources: DictionarySource[] = ["ecdict", "biology", "mdx"];
const extensions: Record<DictionaryFile, string> = {
  mdx: "mdx",
  mdd: "mdd",
  ecdict: "csv",
  biology: "csv",
};
const active = new Map<DictionarySource, { stamp: string; worker: Worker }>();
const invalid = new Map<DictionarySource, { stamp: string; message: string }>();
let pending: Promise<unknown> = Promise.resolve();
// 配置切换、索引打开与查询共用顺序，旧查询不可能借到新词典的发音。
function exclusive<T>(operation: () => Promise<T>) {
  const result = pending.then(operation);
  pending = result.catch(() => undefined);
  return result;
}
function stopWorker(source: DictionarySource) {
  if (source === "mdx") generation++;
  const reader = active.get(source);
  active.delete(source);
  invalid.delete(source);
  if (reader) void reader.worker.terminate();
}
async function loadPaths() {
  if (paths) return paths;
  const data: DictionaryPaths = { mdx: null, mdd: null, ecdict: null, biology: null };
  try {
    const value = JSON.parse(await readFile(configFile(), "utf8"));
    for (const kind of Object.keys(data) as DictionaryFile[]) {
      if (typeof value[kind] === "string") data[kind] = value[kind];
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  return (paths = data);
}
function callWorker<K extends keyof WorkerCalls>(
  worker: Worker,
  kind: K,
  value: WorkerCalls[K]["input"]
) {
  return new Promise<WorkerCalls[K]["output"]>((resolve, reject) => {
    const finish = () => {
      worker.off("message", message);
      worker.off("error", fail);
      worker.off("exit", exit);
      clearTimeout(timer);
    };
    const message = (reply: { error?: string; value: WorkerCalls[K]["output"] }) => {
      finish();
      if (reply.error) reject(new Error(reply.error));
      else resolve(reply.value);
    };
    const fail = (err: Error) => {
      finish();
      reject(err);
    };
    const exit = () => fail(new Error("词典读取线程已退出"));
    const timer = setTimeout(() => {
      void worker.terminate();
      fail(new Error("词典读取超时"));
    }, 60000);
    worker.once("message", message).once("error", fail).once("exit", exit);
    worker.postMessage({ kind, value });
  });
}
async function openReader(config: DictionaryPaths, source: DictionarySource) {
  const builtIn = source !== "mdx" && !config[source];
  const packed = builtIn && source === "ecdict";
  const path = builtIn
    ? join(
        app.isPackaged ? process.resourcesPath : join(app.getAppPath(), "build"),
        "dictionaries",
        packed ? "ecdict.brpack" : "biology.csv"
      )
    : config[source];
  if (!path) return null;
  const stamps = [];
  for (const kind of source === "mdx" ? (["mdx", "mdd"] as const) : [source]) {
    const file = kind === source ? path : config[kind];
    if (!file) continue;
    try {
      if (
        !isAbsolute(file) ||
        extname(file).toLowerCase() !== (packed ? ".brpack" : `.${extensions[kind]}`)
      )
        throw new Error("词典文件路径无效");
      const info = await stat(file);
      if (!info.isFile()) throw new Error("不是普通文件");
      stamps.push([file, info.size, info.mtimeMs, info.ino]);
    } catch (error) {
      stopWorker(source);
      throw new Error(
        `${basename(file)}：${(error as NodeJS.ErrnoException).code === "ENOENT" ? "文件不存在" : "读取失败"}`
      );
    }
  }
  const stamp = JSON.stringify(stamps);
  const reader = active.get(source);
  if (reader?.stamp === stamp) return reader.worker;
  const failure = invalid.get(source);
  if (failure?.stamp === stamp) throw new Error(failure.message);
  stopWorker(source);
  const script = source === "mdx" ? "local-dictionary-worker.js" : "dictionary-csv-worker.js";
  const worker = new Worker(join(__dirname, script), {
    workerData: source === "mdx" ? config : { source, file: path, packed },
    trackUnmanagedFds: true,
    resourceLimits: { maxOldGenerationSizeMb: 384 },
  });
  active.set(source, { worker, stamp });
  worker.on("error", error => console.warn("[local-dictionary]", error));
  worker.once("exit", () => {
    if (active.get(source)?.worker === worker) {
      active.delete(source);
      if (source === "mdx") generation++;
    }
  });
  try {
    await callWorker(worker, "ready", undefined);
  } catch (error) {
    if (active.get(source)?.worker === worker) stopWorker(source);
    invalid.set(source, { stamp, message: error instanceof Error ? error.message : String(error) });
    throw error;
  }
  return worker;
}
async function snapshot(): Promise<DictionaryStatus> {
  const data = await loadPaths();
  const status: DictionaryStatus = { files: { ...data }, errors: {} };
  for (const key of Object.keys(data) as DictionaryFile[]) {
    const path = data[key];
    status.files[key] = path && basename(path);
  }
  await Promise.all(
    sources.map(async source => {
      try {
        await openReader(data, source);
      } catch (error) {
        status.errors[source] = error instanceof Error ? error.message : String(error);
      }
    })
  );
  return status;
}
async function lookupSource<T>(
  config: DictionaryPaths,
  source: DictionarySource,
  read: (worker: Worker) => Promise<T | null>
): Promise<SourceResult<T>> {
  try {
    const worker = await openReader(config, source);
    if (!worker) return { kind: "unconfigured" };
    const entry = await read(worker);
    return entry ? { kind: "found", entry } : { kind: "missing" };
  } catch {
    return { kind: "unavailable" };
  }
}
function caller(event: CommandEvent, focused = false) {
  const sender = event.sender as WebContents;
  const win = BrowserWindow.fromWebContents(sender);
  if (!win || event.senderFrame !== sender.mainFrame || (focused && !win.isFocused()))
    throw new Error("请在应用窗口内操作");
  return win;
}
export async function registerLocalDictionary() {
  app.once("will-quit", () => sources.forEach(stopWorker));
  dictionaryCommands.status.register(event => {
    caller(event);
    return exclusive(snapshot);
  });
  dictionaryCommands.configure.register((event, kind, action) => {
    const win = caller(event, true);
    if (!Object.hasOwn(extensions, kind) || !["choose", "remove"].includes(action))
      throw new Error("无效的词典操作");
    return exclusive(async () => {
      const current = await loadPaths();
      let selected: string | null = null;
      if (action === "choose") {
        if (kind === "mdd" && !current.mdx) throw new Error("请先选择 MDX 词典");
        const result = await dialog.showOpenDialog(win, {
          properties: ["openFile"],
          filters: [{ name: kind.toUpperCase(), extensions: [extensions[kind]] }],
        });
        if (result.canceled || !result.filePaths[0]) return snapshot();
        selected = result.filePaths[0];
        if (extname(selected).toLowerCase() !== `.${extensions[kind]}`)
          throw new Error(`请选择 .${extensions[kind]} 文件`);
      }
      const next =
        kind === "mdx"
          ? {
              ...current,
              mdx: selected,
              mdd: selected && selected === current.mdx ? current.mdd : null,
            }
          : { ...current, [kind]: selected };
      const file = configFile();
      await writeFile(file + ".tmp", JSON.stringify(next), { mode: 0o600 });
      await rename(file + ".tmp", file);
      stopWorker(kind === "mdd" ? "mdx" : kind);
      paths = next;
      return snapshot();
    });
  });
  dictionaryCommands.lookup.register((event, query) => {
    caller(event);
    if (typeof query !== "string" || !query.trim() || query.length > 256)
      throw new Error("请选择不超过 256 个字符的词或短语");
    return exclusive(async () => {
      const config = await loadPaths();
      const terms = (source: CsvSource) =>
        lookupSource(config, source, worker => callWorker(worker, "terms", query));
      const [ecdict, biology, mdx] = await Promise.all([
        terms("ecdict"),
        terms("biology"),
        lookupSource(config, "mdx", async worker => {
          const entry = await callWorker(worker, "lookup", query);
          return entry && { entry, generation };
        }),
      ]);
      return { ecdict, biology, mdx };
    });
  });
  dictionaryCommands.audio.register((event, expected, key) => {
    caller(event);
    if (typeof key !== "string" || key.length > 512 || !/\.(?:mp3|ogg|wav|m4a)$/i.test(key))
      return null;
    return exclusive(async () => {
      const worker = await openReader(await loadPaths(), "mdx");
      return worker && generation === expected ? callWorker(worker, "audio", key) : null;
    });
  });
}
