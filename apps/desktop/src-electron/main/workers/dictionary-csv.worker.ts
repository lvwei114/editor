import { parentPort, workerData } from "node:worker_threads";
import type { CsvSource } from "@/commands/contracts/local-dictionary";
import { openPackedEcdict } from "../modules/local-dictionary/packed-ecdict";
import { openCsvIndex } from "../modules/local-dictionary/csv-index";
import type { WorkerRequest } from "../modules/local-dictionary/protocol";

const port = parentPort;
if (!port) throw new Error("词典读取需要独立线程");
const { source, file, packed } = workerData as { source: CsvSource; file: string; packed: boolean };
let index: ReturnType<typeof openCsvIndex> | ReturnType<typeof openPackedEcdict> | undefined;
port.on("message", async (request: WorkerRequest) => {
  try {
    const lookup = await (index ??= packed ? openPackedEcdict(file) : openCsvIndex(source, file));
    if (request.kind === "ready") port.postMessage({ value: true });
    else if (request.kind === "terms") port.postMessage({ value: lookup(request.value) });
    else throw new Error("无效的词典操作");
  } catch (error) {
    port.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
});
