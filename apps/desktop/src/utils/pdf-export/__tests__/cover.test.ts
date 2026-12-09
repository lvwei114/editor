import { expect, it } from "vitest";
import { parseDataUri, type AssetIo } from "@/utils/content-transfer/assets";
import { buildPdfCover } from "../cover";

const title = '<em>Notebook</em> & "notes"';
const author = '<i>Author</i> & "editor"';
const description = '<script>ignored()</script> & "details"';
const image = new Uint8Array([137, 80, 78, 71]);
const io: AssetIo = {
  resolveLocalMediaPath: async source => {
    if (source === "file:///home/cover%231.png" || source === "~/.editor/resources/cover#1.png") {
      return "/home/cover#1.png";
    }
    return source;
  },
  readBinaryFile: async path => {
    if (path !== "/home/cover#1.png") throw new Error("Image unavailable");
    return image;
  },
};

const parse = (html: string) => {
  const template = document.createElement("template");
  template.innerHTML = html;
  return template.content;
};

it.each(["file:///home/cover%231.png", "~/.editor/resources/cover#1.png"])(
  "embeds %s and preserves metadata as text",
  async coverImageSrc => {
    const fragment = parse(await buildPdfCover({ title, author, description, coverImageSrc }, io));
    expect(fragment.querySelector("header > h1")?.textContent).toBe(title);
    expect(Array.from(fragment.querySelectorAll("p"), p => p.textContent)).toEqual([
      author,
      description,
    ]);
    expect(fragment.querySelector("em, i, script")).toBeNull();
    const embedded = fragment.querySelector("img");
    expect(embedded?.getAttribute("alt")).toBe(title);
    expect(parseDataUri(embedded?.getAttribute("src") ?? "")).toEqual({
      mimeType: "image/png",
      bytes: image,
    });
  }
);

it("keeps a typographic cover on missing image files without rendering a broken image", async () => {
  const fragment = parse(await buildPdfCover({ title, coverImageSrc: "file:///missing.png" }, io));
  expect(fragment.querySelector("header > h1")?.textContent).toBe(title);
  expect(fragment.querySelector("img")).toBeNull();
});
