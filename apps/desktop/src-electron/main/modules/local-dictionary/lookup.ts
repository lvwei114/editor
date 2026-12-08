export const normalizeHead = (word: string) => word.trim().replace(/\s+/g, " ").toLowerCase();

/** 先保留词典自己的复数和独立义项，只在原词缺失时尝试规则词形。 */
export function lookupCandidates(query: string) {
  const term = query.trim().replace(/\s+/g, " ");
  const word = term.toLowerCase();
  const candidates = [term];
  if (/\b[a-z]+ies$/.test(word)) candidates.push(word.slice(0, -3) + "y");
  if (/(?:sh|ch|x|z|ss)es$/.test(word)) candidates.push(word.slice(0, -2));
  if (/\b[a-z]+s$/.test(word)) candidates.push(word.slice(0, -1));
  return candidates;
}

export function resolveWord(
  query: string,
  read: (word: string) => { word: string; text: string } | null
) {
  let found: ReturnType<typeof read> = null;
  for (const candidate of lookupCandidates(query)) {
    found = read(candidate);
    if (found) break;
  }
  const seen = new Set<string>();
  while (found) {
    const text = found.text.replace(/\0+$/g, "").trim();
    if (!text.startsWith("@@@LINK=")) return { word: found.word, text };
    const next = text.slice(8).trim();
    if (!next) return null;
    if (seen.has(next) || seen.size >= 32) throw new Error("词条重定向循环或过长");
    seen.add(next);
    found = read(next);
  }
  return null;
}
