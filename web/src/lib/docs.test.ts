import type { Nodes, Root } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { describe, expect, it } from "vitest";

import { curatorDoc, docTitle } from "./docs";
import { DOC_PAGES, docPage, docsHref } from "./docsLinks";

async function transform(markdown: string, page = DOC_PAGES[0]): Promise<Root> {
  const processor = unified().use(remarkParse).use(remarkGfm).use(curatorDoc(page).plugin);
  return (await processor.run(processor.parse(markdown))) as Root;
}

function nodes(tree: Nodes): Nodes[] {
  return [tree, ...("children" in tree ? (tree.children as Nodes[]).flatMap(nodes) : [])];
}

describe("images in the imported docs", () => {
  it("drops a remote reference-style badge with its link and definition", async () => {
    const tree = await transform("[![CI][ci-badge]][ci] Text.\n\n[ci-badge]: https://github.com/x/y/badge.svg\n[ci]: https://github.com/x/y/actions\n");
    const types = nodes(tree).map((node) => node.type);
    expect(types).not.toContain("imageReference");
    expect(types).not.toContain("linkReference");
    expect(nodes(tree).filter((node) => node.type === "definition").map((node) => (node as { identifier: string }).identifier)).toEqual(["ci"]);
  });

  it("points a relative reference-style image at the vendored copy", async () => {
    const tree = await transform("![Diagram][diagram]\n\n[diagram]: img/flow.png\n");
    const definition = nodes(tree).find((node) => node.type === "definition") as { url: string };
    expect(definition.url).toMatch(/^\/docs\/curator\/(?:.*\/)?img\/flow\.png$/);
    expect(nodes(tree).map((node) => node.type)).toContain("imageReference");
  });

  it("keeps a local image whose definition its link also uses", async () => {
    const tree = await transform("[![Diagram][d]][d]\n\n[d]: img/flow.png\n");
    const image = nodes(tree).find((node) => node.type === "image") as { url: string; alt: string } | undefined;
    expect(image?.url).toMatch(/^\/docs\/curator\/(?:.*\/)?img\/flow\.png$/);
    expect(image?.alt).toBe("Diagram");
    const link = nodes(tree).find((node) => node.type === "linkReference") as { children: Nodes[] } | undefined;
    expect(link?.children.map((node) => node.type)).toEqual(["image"]);
    expect(nodes(tree).map((node) => node.type)).not.toContain("imageReference");
  });

  it("drops a relative image that points outside the curator docs", async () => {
    const depth = DOC_PAGES[0].file.split("/").length;
    const outside = `${"../".repeat(depth)}argus-lens/docs/x.png`;
    const tree = await transform(`![Lens](${outside})\n\n![Ref][lens]\n\n[lens]: ${outside}\n`);
    const types = nodes(tree).map((node) => node.type);
    expect(types).not.toContain("image");
    expect(types).not.toContain("imageReference");
    expect(JSON.stringify(tree)).not.toContain("/docs/curator/..");
  });
});

describe("root-relative targets in the imported docs", () => {
  // On GitHub a leading `/` is the root of curator's repo, whatever directory the page sits in.
  const page = docPage("docs/scoring.md");

  it("points a root-relative image at the vendored copy's root, not the page's directory", async () => {
    const tree = await transform("![Flow](/assets/flow.png)\n", page);
    const image = nodes(tree).find((node) => node.type === "image") as { url: string };
    expect(image.url).toBe("/docs/curator/assets/flow.png");
  });

  it("drops an image whose target is the repo root itself, which is no file", async () => {
    const tree = await transform("![Root](/)\n", page);
    expect(nodes(tree).map((node) => node.type)).not.toContain("image");
    expect(JSON.stringify(tree)).not.toContain("/docs/curator/.");
  });

  it("resolves a root-relative link as a path in curator's repo", async () => {
    const tree = await transform("[Usage](/docs/nudity.md#top) and [Code](/src/x.py)\n", page);
    const urls = nodes(tree).filter((node) => node.type === "link").map((node) => (node as { url: string }).url);
    expect(urls[0]).toBe(docsHref(docPage("docs/nudity.md"), "top"));
    expect(urls[1]).toMatch(/^https:\/\/github\.com\/.+\/blob\/[^/]+\/src\/x\.py$/);
  });
});

describe("doc titles", () => {
  const page = docPage("docs/scoring.md");

  it("skips a `# ` comment inside a fenced code block before the title", () => {
    const md = "```sh\n# install deps\npip install x\n```\n\n~~~~\n# also code\n~~~\n~~~~\n\n# Scoring `quality`\n\nText.\n";
    expect(docTitle(page, md)).toBe("Scoring quality");
  });

  it("still reads a title at the top, and falls back to the slug without one", () => {
    expect(docTitle(page, "# Scoring\n\n```\n# not this\n```\n")).toBe("Scoring");
    expect(docTitle(page, "```\n# only code\n```\n")).toBe(page.slug);
  });
});
