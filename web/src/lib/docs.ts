/**
 * argus-curator's docs, as committed under `content/curator/` by `npm run docs:pull`, turned into a page at
 * render time on the server. Nothing is fetched at runtime and nothing is injected as HTML: the markdown
 * becomes React elements (react-markdown, no rehype-raw), so the page needs no CSP source it does not
 * already have. Adapted from argus-safelight's copy (src/lib/docs.ts).
 *
 * The transforms, in one remark pass:
 * - the `#` title goes (the page shows it in its own header);
 * - every heading gets GitHub's id, counted over the whole file, so a deep link means what it means on GitHub;
 * - links to another imported doc stay on this site, links into curator's repo go to GitHub at the recorded
 *   commit, and `../<sibling>/...` goes to that sibling's `dev`;
 * - remote images (badges), inline or by reference, are dropped with their definitions, since `img-src` would
 *   block them, and so are relative ones outside the vendored copy; the rest load from that copy.
 * Raw HTML is skipped by the renderer.
 */
import { readFileSync } from "node:fs";
import { join, posix } from "node:path";

import type { Heading, Image, ImageReference, Link, Nodes, Root, RootContent } from "mdast";

import { CURATOR, DOC_PAGES, curatorLinks, docsHref, type CuratorPin, type DocPage } from "./docsLinks";

const CONTENT = join(process.cwd(), "content", "curator");

export function readDoc(page: DocPage): string {
  return readFileSync(join(CONTENT, page.file), "utf8");
}

const textOf = (node: Nodes): string =>
  "value" in node && typeof node.value === "string" ? node.value : "children" in node ? (node.children as Nodes[]).map(textOf).join("") : "";

/** The first `# ` heading outside a fenced code block, where a `# comment` line is code, not a title. */
function firstTitleLine(markdown: string): string | null {
  let fence: { char: string; length: number } | null = null;
  for (const line of markdown.split(/\r?\n/)) {
    // A fence is 3+ backticks or tildes after up to 3 spaces; it closes on the same character, at least as long.
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (marker && marker[1][0] === fence.char && marker[1].length >= fence.length && line.trim() === marker[1]) fence = null;
      continue;
    }
    if (marker) {
      fence = { char: marker[1][0], length: marker[1].length };
      continue;
    }
    const heading = /^# (.+)$/.exec(line);
    if (heading) return heading[1];
  }
  return null;
}

/** The page's `#` title, for the nav and the page header. The README's is the package name. */
export function docTitle(page: DocPage, markdown: string = readDoc(page)): string {
  if (page.file === "README.md") return "Overview";
  const found = firstTitleLine(markdown);
  return found ? found.replace(/`/g, "").trim() : page.slug;
}

/** GitHub's heading ids (github-slugger): lower case, punctuation dropped, spaces to hyphens, repeats numbered. */
export function slugger() {
  const seen = new Map<string, number>();
  return (text: string): string => {
    const base = text
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
      .replace(/ /g, "-");
    // As github-slugger: a numbered slug is skipped when a heading already took it ("Foo", "Foo",
    // "Foo 1" are foo, foo-1, foo-1-1), and every slug handed out is taken, numbered or not.
    let slug = base;
    while (seen.has(slug)) {
      const count = (seen.get(base) ?? 0) + 1;
      seen.set(base, count);
      slug = `${base}-${count}`;
    }
    seen.set(slug, 0);
    return slug;
  };
}

export interface DocHeading {
  depth: number;
  text: string;
  id: string;
}

const isRemote = (url: string) => /^[a-z][a-z0-9+.-]*:|^\/\//i.test(url);

/** A path in curator's repo, as GitHub reads it: a leading `/` is the repo root, anything else is beside the page. */
const repoPath = (path: string, page: DocPage) =>
  posix.normalize(path.startsWith("/") ? path.replace(/^\/+/, "") || "." : posix.join(posix.dirname(page.file), path));

/** Every relative target resolved: on this site when it is an imported doc, else GitHub at the recorded commit. */
function resolveUrl(url: string, page: DocPage, record: CuratorPin): string {
  if (isRemote(url) || url.startsWith("#")) return url;
  const [path, anchor] = url.split("#", 2);
  const target = repoPath(path, page);
  if (target.startsWith("../")) {
    // A sibling repo in the suite's checkout layout: `../argus-lens/README.md`.
    const [repo, ...rest] = target.slice(3).split("/");
    return `https://github.com/${record.repo.split("/")[0]}/${repo}/blob/dev/${rest.join("/")}${anchor ? `#${anchor}` : ""}`;
  }
  const imported = DOC_PAGES.find((doc) => doc.file === target);
  if (imported) return docsHref(imported, anchor);
  return `${curatorLinks(record).blob(target)}${anchor ? `#${anchor}` : ""}`;
}

/** Where a relative image loads from: the vendored copy. Null for one the page cannot serve (remote, or outside the copy). */
function imageSrc(url: string, page: DocPage): string | null {
  if (isRemote(url)) return null;
  const target = repoPath(url, page);
  return target === "." || target === ".." || target.startsWith("../") ? null : `/docs/curator/${target}`;
}

function remove(node: Nodes, parent: Nodes | null) {
  if (parent && "children" in parent) (parent.children as Nodes[]).splice((parent.children as Nodes[]).indexOf(node), 1);
}

function walk(node: Nodes, visit: (node: Nodes, parent: Nodes | null) => void, parent: Nodes | null = null) {
  visit(node, parent);
  if ("children" in node) for (const child of [...(node.children as Nodes[])]) walk(child, visit, node);
}

/** The remark plugin for one page. Collects the headings it kept, for the page's contents list. */
export function curatorDoc(page: DocPage, record: CuratorPin = CURATOR) {
  const headings: DocHeading[] = [];
  const plugin = () => (tree: Root) => {
    const slug = slugger();
    const ids = new Map<Heading, string>();
    walk(tree, (node) => {
      if (node.type === "heading") ids.set(node, slug(textOf(node)));
    });
    tree.children = tree.children.filter((node: RootContent) => !(node.type === "heading" && node.depth === 1));

    walk(tree, (node) => {
      if (node.type !== "heading") return;
      const id = ids.get(node)!;
      node.data = { ...node.data, hProperties: { ...node.data?.hProperties, id } };
      headings.push({ depth: node.depth, text: textOf(node), id });
    });

    // A definition only images use (`[![CI][ci-badge]][ci]` with `[ci-badge]: …svg`) is an image's source, not a link.
    const imageIds = new Set<string>();
    const linkIds = new Set<string>();
    walk(tree, (node) => {
      if (node.type === "imageReference") imageIds.add(node.identifier);
      if (node.type === "linkReference") linkIds.add(node.identifier);
    });
    const imageDefs = new Map<string, string>();
    // A definition both kinds use (`[![diagram][d]][d]`, a clickable image) stays a link; its images
    // become inline ones with the vendored source, taken before the link rewrite changes the url.
    const sharedImages = new Map<string, { url: string; title: string | null | undefined }>();
    walk(tree, (node) => {
      if (node.type !== "definition" || !imageIds.has(node.identifier) || !linkIds.has(node.identifier)) return;
      const src = imageSrc(node.url, page);
      if (src) sharedImages.set(node.identifier, { url: src, title: node.title });
    });
    walk(tree, (node, parent) => {
      if (node.type === "definition" && imageIds.has(node.identifier) && !linkIds.has(node.identifier)) {
        const src = imageSrc(node.url, page);
        if (src) {
          node.url = src;
          imageDefs.set(node.identifier, src);
        } else remove(node, parent);
      } else if (node.type === "link" || node.type === "definition") {
        (node as Link).url = resolveUrl(node.url, page, record);
      } else if (node.type === "image") {
        const src = imageSrc((node as Image).url, page);
        if (src) (node as Image).url = src;
        else remove(node, parent);
      }
    });
    walk(tree, (node, parent) => {
      if (node.type !== "imageReference" || imageDefs.has(node.identifier)) return;
      const shared = sharedImages.get(node.identifier);
      if (shared && parent && "children" in parent) {
        const image: Image = { type: "image", url: shared.url, title: shared.title, alt: (node as ImageReference).alt, position: node.position };
        (parent.children as Nodes[])[(parent.children as Nodes[]).indexOf(node)] = image;
      } else remove(node, parent);
    });
    // A badge's link is empty once its image is gone.
    walk(tree, (node, parent) => {
      if ((node.type === "link" || node.type === "linkReference") && node.children.length === 0) remove(node, parent);
    });
  };
  return { plugin, headings };
}

/** The page's headings, worked out before it renders, for its contents list and the anchor test. */
export async function docHeadings(page: DocPage, markdown: string = readDoc(page), record: CuratorPin = CURATOR): Promise<DocHeading[]> {
  const [{ unified }, { default: remarkParse }, { default: remarkGfm }] = await Promise.all([import("unified"), import("remark-parse"), import("remark-gfm")]);
  const doc = curatorDoc(page, record);
  const processor = unified().use(remarkParse).use(remarkGfm).use(doc.plugin);
  await processor.run(processor.parse(markdown));
  return doc.headings;
}
