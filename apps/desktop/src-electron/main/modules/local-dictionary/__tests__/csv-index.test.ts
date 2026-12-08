// @vitest-environment node
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { openPackedEcdict } from "../packed-ecdict";
import { openCsvIndex } from "../csv-index";

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "tau-dictionary-csv-"));
});
afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

it("按字节回读带 BOM、引号和跨行字段的记录，同词的不同学门都保留", async () => {
  const file = join(folder, "terms.csv");
  await writeFile(
    file,
    '\uFEFF學門,中文名稱,英文名稱\r\n甲,"译,名",Sample phrase\r\n乙,"第""二""\r\n行",alias; sample phrase'
  );
  const lookup = await openCsvIndex("biology", file);
  expect(lookup("SAMPLE  PHRASES")).toEqual([
    { word: "Sample phrase", translation: "译,名", subject: "甲" },
    { word: "alias; sample phrase", translation: '第"二"\r\n行', subject: "乙" },
  ]);
  expect(lookup("译,名")).toBeNull();
});

it("ECDICT 还原转义换行，缺少中文释义时读取同一行的英文释义", async () => {
  const file = join(folder, "terms.csv");
  await writeFile(file, 'word,definition,translation\nword,,one\\ntwo\nother,"a,b",');
  const lookup = await openCsvIndex("ecdict", file);
  expect(lookup("WORDS")?.[0].translation).toBe("one\ntwo");
  expect(lookup("other")?.[0].translation).toBe("a,b");
  await expect(openCsvIndex("biology", file)).rejects.toThrow();
});

it("内置精简不会丢失同词多义、跨行英文回退或精确复数优先级", async () => {
  const file = join(folder, "terms.csv");
  const biology = join(folder, "source-biology.csv");
  await writeFile(
    file,
    [
      "word,definition,translation",
      'study,"first,\nsecond",',
      "cells,,复数义",
      "cell,,单数义",
      "STUDY,,中文\\n义项",
      "empty,,",
    ].join("\n")
  );
  await writeFile(biology, "英文名稱,中文名稱\ncell,細胞\n");
  const script = fileURLToPath(
    new URL("../../../../../scripts/build-local-dictionaries.mjs", import.meta.url)
  );
  execFileSync(process.execPath, [script, file, biology, folder]);
  const lookup = openPackedEcdict(join(folder, "ecdict.brpack"));
  expect(lookup("STUDIES")).toEqual([
    { word: "study", translation: "first,\nsecond" },
    { word: "STUDY", translation: "中文\n义项" },
  ]);
  expect(lookup("CELLS")).toEqual([{ word: "cells", translation: "复数义" }]);
  expect(lookup("empty")).toBeNull();
});
