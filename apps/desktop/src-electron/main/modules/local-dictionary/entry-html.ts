import { parseFragment, type DefaultTreeAdapterMap } from "parse5";

const tags = new Set(
  "a abbr article aside b bdi bdo blockquote br caption cite code dd del details dfn div dl dt em figcaption figure footer h1 h2 h3 h4 h5 h6 header hr i kbd li main mark ol p pre q rp rt ruby s section small span strong sub summary sup table tbody td th thead tr u ul".split(
    " "
  )
);
const discard = new Set([
  "script",
  "style",
  "template",
  "noscript",
  "iframe",
  "object",
  "embed",
  "svg",
  "math",
  "textarea",
  "title",
]);
const escape = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

/** 从无浏览器副作用的语法树重建展示标签；不序列化任何 URL、事件或词典提供的表单控件。 */
export function entryMarkup(source: string, hasAudio: boolean) {
  const sheets = new Set<string>();
  function render(node: DefaultTreeAdapterMap["childNode"], depth: number): string {
    if (node.nodeName === "#text" && "value" in node) return escape(node.value);
    if (!("tagName" in node) || depth > 128 || discard.has(node.tagName)) return "";
    const tag = node.tagName;
    const attr = (name: string) => node.attrs.find(a => a.name === name)?.value ?? "";
    if (tag === "link" && attr("rel").toLowerCase().split(/\s+/).includes("stylesheet")) {
      const file = attr("href").replace(/^\.\//, "");
      if (sheets.size < 4 && /^[\p{L}\p{N} _.-]{1,180}\.css$/iu.test(file)) sheets.add(file);
      return "";
    }
    const body = node.childNodes.map(child => render(child, depth + 1)).join("");
    if (!tags.has(tag)) return body;
    let attrs = ["class", "id", "lang", "title", "colspan", "rowspan"]
      .filter(key => attr(key))
      .map(key => ` ${key}="${escape(attr(key))}"`)
      .join("");
    if (tag === "a") {
      const link = /^(entry|sound):\/\/(.{1,512})$/i.exec(attr("href"));
      if (link) {
        const audio = link[1].toLowerCase() === "sound";
        if (audio && !hasAudio) attrs += ' aria-disabled="true"';
        else
          attrs += ` role="button" tabindex="0" data-${audio ? "audio" : "word"}="${escape(link[2])}"`;
        return `<a${attrs}>${body || (audio ? "♪" : escape(link[2]))}</a>`;
      }
    }
    return tag === "br" || tag === "hr" ? `<${tag}${attrs}>` : `<${tag}${attrs}>${body}</${tag}>`;
  }
  const html = parseFragment(source)
    .childNodes.map(n => render(n, 0))
    .join("");
  return { html, sheets: [...sheets] };
}
