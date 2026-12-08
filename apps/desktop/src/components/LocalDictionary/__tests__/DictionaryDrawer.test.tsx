import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it } from "vitest";
import { PageProvider } from "@/page/PageProvider";
import type { DictionaryResult } from "@/commands/contracts/local-dictionary";
import { DictionaryDrawer } from "../DictionaryDrawer";

it("各来源独立折叠，收起卸载详细释义，切词恢复默认展开状态", () => {
  const client = new QueryClient({ defaultOptions: { queries: { enabled: false } } });
  for (const word of ["cell", "gene"]) {
    client.setQueryData<DictionaryResult>(["local-dictionary", "entry", word], {
      ecdict: { kind: "found", entry: [{ word, translation: "quick definition" }] },
      biology: { kind: "found", entry: [{ word, translation: "biology definition" }] },
      mdx: {
        kind: "found",
        entry: { generation: 1, entry: { word, html: "", css: "", hasAudio: false } },
      },
    });
  }
  const container = document.createElement("div");
  const root = createRoot(container);
  const render = (word: string) =>
    act(() =>
      root.render(
        <PageProvider initialKey="home">
          <QueryClientProvider client={client}>
            <DictionaryDrawer word={word} onWord={render} onClose={() => {}} />
          </QueryClientProvider>
        </PageProvider>
      )
    );
  const header = (source: string) => {
    const button = Array.from(
      container.querySelectorAll<HTMLButtonElement>("button[aria-expanded]")
    ).find(el => el.closest("section")?.textContent?.includes(source));
    if (!button) throw new Error(`Missing dictionary section: ${source}`);
    return button;
  };
  try {
    render("cell");
    const quick = header("quick definition"),
      biology = header("biology definition"),
      mdx = header("MDX");
    expect(quick.getAttribute("aria-expanded")).toBe("true");
    expect(biology.getAttribute("aria-expanded")).toBe("true");
    expect(mdx.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector("iframe")).toBeNull();
    act(() => {
      quick.click();
      mdx.click();
    });
    expect(quick.getAttribute("aria-expanded")).toBe("false");
    expect(biology.getAttribute("aria-expanded")).toBe("true");
    expect(mdx.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector("iframe")?.title).toBe("cell");
    act(() => mdx.click());
    expect(container.querySelector("iframe")).toBeNull();
    act(() => {
      mdx.click();
      biology.click();
    });
    render("gene");
    expect(header("quick definition").getAttribute("aria-expanded")).toBe("true");
    expect(header("biology definition").getAttribute("aria-expanded")).toBe("true");
    expect(header("MDX").getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector("iframe")).toBeNull();
  } finally {
    act(() => root.unmount());
    client.clear();
  }
});
