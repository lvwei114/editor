import { expect, it } from "vitest";
import { entryMarkup } from "../entry-html";
import { resolveWord } from "../lookup";

function dictionary(entries: Record<string, string>) {
  return (word: string) => (Object.hasOwn(entries, word) ? { word, text: entries[word] } : null);
}

it("词头仅大小写不同的真实跳转不是循环，真正重复的跳转会停止", () => {
  // 牛津将小写缩写重定向到同名大写词头。
  const read = dictionary({
    dna: "@@@LINK=DNA\r\n\0",
    DNA: "definition\0",
    one: "@@@LINK=two",
    two: "@@@LINK=one",
  });
  expect(resolveWord("dna", read)).toEqual({ word: "DNA", text: "definition" });
  expect(() => resolveWord("one", read)).toThrow();
});

it("仅在原词未收录时查规则原形，不把未收录的短语改成单词", () => {
  const read = dictionary({
    glass: "material",
    glasses: "spectacles",
    study: "learn",
    cell: "unit",
  });
  expect(resolveWord("glasses", read)?.text).toBe("spectacles");
  expect(resolveWord("studies", read)?.word).toBe("study");
  expect(resolveWord("cells", read)?.word).toBe("cell");
  expect(resolveWord("cell cycle", read)).toBeNull();
});

it("只保留词条排版、同目录 CSS 名与受控查词/发音动作", () => {
  const source = `<link rel="stylesheet" href="./local.css"><link rel="stylesheet" href="../other.css">
    <script src="dictionary.js"></script><div class="entry" onclick="toggle()"><b>Word</b>
    <a href="entry://other">See also</a><a href="sound://word.mp3">Listen</a>
    <a href="https://example.com">Page</a><img src="photo.jpg"></div>`;
  const { sheets, html } = entryMarkup(source, true);
  const doc = new DOMParser().parseFromString(html, "text/html");
  expect(sheets).toEqual(["local.css"]);
  expect(doc.querySelector(".entry b")?.textContent).toBe("Word");
  expect(doc.querySelector("script,link,[href],[src],[onclick]")).toBeNull();
  expect(doc.querySelector('[data-word="other"]')?.textContent).toBe("See also");
  expect(doc.querySelector('[data-audio="word.mp3"]')?.textContent).toBe("Listen");
  const silent = new DOMParser().parseFromString(entryMarkup(source, false).html, "text/html");
  expect(silent.querySelector("[data-audio]")).toBeNull();
  expect(silent.querySelector('[aria-disabled="true"]')?.textContent).toBe("Listen");
});
