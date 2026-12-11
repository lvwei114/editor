export type VideoNoteFormat = "callout" | "tau";

const blockKinds = { info: "NOTE", warning: "WARNING", tip: "TIP" } as const;

export function formatVideoNotes(markdown: string, format: VideoNoteFormat = "callout"): string {
  if (format === "tau") return markdown;
  const lines = markdown.split(/\r?\n/);
  const output: string[] = [];
  let fence: string | undefined;
  let block: { opening: string; marker: string; title?: string; body: string[] } | undefined;
  for (const line of lines) {
    const delimiter = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (
        delimiter && delimiter[1][0] === fence[0] && delimiter[1].length >= fence.length &&
        !delimiter[2].trim()
      ) fence = undefined;
    } else if (delimiter) {
      fence = delimiter[1];
    } else if (block && /^:::[ \t]*$/.test(line)) {
      output.push(`> [!${block.marker}]`);
      if (block.title) output.push(`> **${block.title}**`, ">");
      output.push(...block.body.map(bodyLine => bodyLine ? `> ${bodyLine}` : ">"));
      block = undefined;
      continue;
    } else if (!block) {
      const match = /^:::(info|warning|tip)(?:\{title="((?:[^"\\]|\\.)*)"\})?[ \t]*$/.exec(line);
      if (match) {
        const kind = match[1] as keyof typeof blockKinds;
        block = { opening: line, marker: blockKinds[kind], title: match[2]?.replace(/\\(["\\])/g, "$1"), body: [] };
        continue;
      }
    }
    (block?.body ?? output).push(line);
  }
  if (block) output.push(block.opening, ...block.body);
  return output.join("\n");
}
