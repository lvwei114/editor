import type { Descendant } from "slate";

type SlateRecord = Record<string, unknown> & {
  type?: unknown;
  text?: unknown;
  children?: unknown[];
};

const REMOVED = Symbol("removed-video-timestamp");
type Token = Descendant | typeof REMOVED;

// 导出的单元格不能删节点，否则会打乱表格列数。
const PRESERVE_CONTAINER_TYPES = new Set(["table-cell", "table-row", "table"]);
const CLOSING_OR_SEPARATOR_PUNCTUATION = /^[，。、；：！？,.;:!?）)》」』】]/;

const isRecord = (value: unknown): value is SlateRecord =>
  typeof value === "object" && value !== null;

const isTextLeaf = (value: unknown): value is SlateRecord & { text: string } =>
  isRecord(value) && typeof value.text === "string" && !Array.isArray(value.children);

const isWhitespaceTextLeaf = (value: unknown): boolean =>
  isTextLeaf(value) && value.text.replace(/\uFEFF/g, "").trim().length === 0;

const hasMeaningfulChildren = (nodes: Descendant[]): boolean =>
  nodes.some(node => !isTextLeaf(node) || !isWhitespaceTextLeaf(node));

const isInlineWrapperType = (type: unknown): boolean =>
  type === "link" ||
  type === "underline" ||
  type === "styled-text" ||
  type === "comment" ||
  type === "kbd";

const withText = (leaf: SlateRecord & { text: string }, text: string): Descendant =>
  ({ ...leaf, text }) as unknown as Descendant;

function collapseRemovedRuns(tokens: Token[]): Token[] {
  const collapsed: Token[] = [];
  for (const token of tokens) {
    if (token === REMOVED && collapsed[collapsed.length - 1] === REMOVED) continue;
    collapsed.push(token);
  }
  // 去掉两个被删时间戳之间仅剩空白或光标占位的文本，避免出现双倍间隔
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 1; i < collapsed.length - 1; i++) {
      if (
        collapsed[i - 1] === REMOVED &&
        collapsed[i + 1] === REMOVED &&
        isWhitespaceTextLeaf(collapsed[i])
      ) {
        collapsed.splice(i, 2);
        changed = true;
        break;
      }
    }
  }
  return collapsed;
}

function cleanAdjacentSeams(tokens: Token[]): Descendant[] {
  const withoutPadding = tokens
    .map((token, index) => {
      if (!isTextLeaf(token)) return token;
      const touchesRemoved = tokens[index - 1] === REMOVED || tokens[index + 1] === REMOVED;
      if (!touchesRemoved || !token.text.includes("\uFEFF")) return token;
      return withText(token, token.text.replace(/\uFEFF/g, ""));
    })
    .filter(token => !(isTextLeaf(token) && token.text.length === 0));

  const merged = collapseRemovedRuns(withoutPadding);

  for (let i = 0; i < merged.length; i++) {
    if (merged[i] !== REMOVED) continue;

    const hasBefore = merged
      .slice(0, i)
      .some(node => node !== REMOVED && !isWhitespaceTextLeaf(node));
    const hasAfter = merged
      .slice(i + 1)
      .some(node => node !== REMOVED && !isWhitespaceTextLeaf(node));

    if (!hasBefore) {
      for (let j = 0; j < i; j++) {
        if (isWhitespaceTextLeaf(merged[j])) merged[j] = REMOVED;
      }
      let k = i + 1;
      while (k < merged.length && merged[k] !== REMOVED && isWhitespaceTextLeaf(merged[k])) {
        merged[k] = REMOVED;
        k++;
      }
      const next = merged[k];
      if (isTextLeaf(next)) {
        merged[k] = withText(next, next.text.replace(/^[ \t]+/, ""));
      }
      continue;
    }

    if (!hasAfter) {
      for (let j = i + 1; j < merged.length; j++) {
        if (isWhitespaceTextLeaf(merged[j])) merged[j] = REMOVED;
      }
      let k = i - 1;
      while (k >= 0 && merged[k] !== REMOVED && isWhitespaceTextLeaf(merged[k])) {
        merged[k] = REMOVED;
        k--;
      }
      const prev = merged[k];
      if (isTextLeaf(prev)) {
        merged[k] = withText(prev, prev.text.replace(/[ \t]+$/, ""));
      }
      continue;
    }

    const prev = merged[i - 1];
    const next = merged[i + 1];
    if (isTextLeaf(prev) && isTextLeaf(next)) {
      const nextTrimmed = next.text.replace(/^[ \t]+/, "");
      const prevHasTrailingSpace = /[ \t]+$/.test(prev.text);
      const nextHasLeadingSpace = /^[ \t]+/.test(next.text);
      if (CLOSING_OR_SEPARATOR_PUNCTUATION.test(nextTrimmed)) {
        merged[i - 1] = withText(prev, prev.text.replace(/[ \t]+$/, ""));
        merged[i + 1] = withText(next, nextTrimmed);
      } else if (prevHasTrailingSpace && nextHasLeadingSpace) {
        merged[i - 1] = withText(prev, prev.text.replace(/[ \t]+$/, ""));
        merged[i + 1] = withText(next, ` ${nextTrimmed}`);
      }
    }
  }

  return merged.filter(
    (token): token is Descendant =>
      token !== REMOVED && !(isTextLeaf(token) && token.text.length === 0)
  );
}

function stripNodeList(nodes: unknown[]): { nodes: Descendant[]; removed: boolean } {
  const tokens: Token[] = [];
  let anyRemoved = false;
  let hasDirectRemoved = false;

  for (const rawNode of nodes) {
    if (!isRecord(rawNode)) continue;

    if (Array.isArray(rawNode.children)) {
      if (rawNode.type === "video-timestamp") {
        tokens.push(REMOVED);
        anyRemoved = true;
        hasDirectRemoved = true;
        continue;
      }

      const childResult = stripNodeList(rawNode.children);
      if (!childResult.removed) {
        tokens.push(rawNode as Descendant);
        continue;
      }

      anyRemoved = true;
      const meaningful = hasMeaningfulChildren(childResult.nodes);
      if (!meaningful) {
        if (PRESERVE_CONTAINER_TYPES.has(String(rawNode.type))) {
          tokens.push({
            ...rawNode,
            children: rawNode.type === "table-cell" ? [{ text: "" }] : [],
          } as Descendant);
        } else if (isInlineWrapperType(rawNode.type)) {
          tokens.push(REMOVED);
          hasDirectRemoved = true;
        }
        // 原先靠时间戳撑起、删后变空的块级节点直接省略，避免导出多余空段落或空列表项
        continue;
      }

      tokens.push({ ...rawNode, children: childResult.nodes } as Descendant);
      continue;
    }

    tokens.push(rawNode as Descendant);
  }

  if (!anyRemoved) {
    return { nodes: nodes as Descendant[], removed: false };
  }

  const nextNodes = hasDirectRemoved
    ? cleanAdjacentSeams(tokens)
    : tokens.filter((token): token is Descendant => token !== REMOVED);

  return { nodes: nextNodes, removed: true };
}

/**
 * 导出 PDF / EPUB 前移除视频时间戳节点及其残留的空白/占位文本。
 */
export function stripVideoTimestamps(content: Descendant[]): Descendant[] {
  if (!Array.isArray(content) || content.length === 0) return [];
  return stripNodeList(content).nodes;
}
