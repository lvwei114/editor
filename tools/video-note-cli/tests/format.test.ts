import { expect, it } from "vitest";
import { formatVideoNotes } from "../src/core/format.js";

it("Callout 保留标题、正文和围栏代码，不转换代码里展示的 Tau 容器", () => {
  const markdown = [
    ':::warning{title="局限"}',
    "```txt",
    ":::",
    "```",
    "需要核对单位。",
    ":::",
    "",
    "~~~md",
    ':::info{title="示例源码"}',
    "示例",
    ":::",
    "~~~",
  ].join("\n");
  const callout = formatVideoNotes(markdown);
  expect(callout).toContain("> [!WARNING]\n> **局限**\n>\n> ```txt\n> :::\n> ```\n> 需要核对单位。");
  expect(callout).toContain('~~~md\n:::info{title="示例源码"}\n示例\n:::\n~~~');
  expect(formatVideoNotes(markdown, "tau")).toBe(markdown);
});
