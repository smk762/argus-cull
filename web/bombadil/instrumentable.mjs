// Makes a copy of a built static demo that is safe and possible for Bombadil to explore. For the Bombadil run only:
// never deploy the copy.
//
//   node bombadil/instrumentable.mjs [outDir] [copyDir]   (the Bombadil job's build-command, after `npm run build:pages`)
//
// The build in outDir (`out`) is read and never written: the pages that lose their CSP go to copyDir
// (`<outDir>-bombadil`), which the job serves. So the folder a deploy uploads cannot be one this script has
// changed, whatever becomes of the marker file it leaves in the copy.
//
// In every page of the copy it swaps the CSP <meta> for one small script:
//
// - The CSP goes, because Bombadil rewrites each script it loads, inline ones included, to track
//   coverage. The demo's CSP allows inline scripts by hash (scripts/csp.mjs), so every rewritten one
//   is refused, Next never hydrates and the page sits on "Loading the recorded scan…": the run would
//   explore a page with nothing on it. The policy itself is checked where it is built:
//   src/lib/csp.test.ts, and scripts/check-static.mjs, which has passed on this folder by now.
// - The script keeps the page's whole list of requests: the browser keeps the first 250 of a page load
//   and drops the rest, and the spec reads that list to say no held frame was fetched and nothing left
//   the origin. Past 250 both would see nothing new.
// - The script keeps the run off the network: a click on a link that leaves this origin does
//   nothing. Bombadil picks a point, the page scrolls, and the click lands on whatever is there by
//   then, such as the family strip's links to the live sites; the spec's own filter on link clicks
//   cannot see that coming.
import { cpSync, existsSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";

const built = process.argv[2] ?? "out";
const out = process.argv[3] ?? `${built.replace(/[\\/]+$/, "")}-bombadil`;
if (!existsSync(built)) {
  console.error(`instrumentable: ${built} does not exist; run \`npm run build:pages\` first`);
  process.exit(1);
}
// The copy may not be the build, hold it or sit inside it: each would put pages without a CSP where a deploy reads.
// Compared as real paths, so a link to the build is the build.
const real = (path) => (existsSync(path) ? realpathSync(path) : resolve(path));
const [from, to] = [real(built), real(out)];
if (from === to || from.startsWith(to + sep) || to.startsWith(from + sep)) {
  console.error(`instrumentable: the copy (${out}) must be a folder apart from the build (${built}), which is never changed`);
  process.exit(1);
}
const MARKER = join(out, ".bombadil-instrumented");
// Only an earlier copy is replaced: it carries the marker. Any other folder with something in it is someone's files.
if (existsSync(out) && !existsSync(MARKER) && readdirSync(out).length > 0) {
  console.error(`instrumentable: ${out} exists and is not a copy this script made; remove it or name another folder`);
  process.exit(1);
}
rmSync(out, { recursive: true, force: true });
cpSync(built, out, { recursive: true });
const META = /<meta http-equiv="Content-Security-Policy"[^>]*>/;
// Any CSP meta still standing after the replace, whatever its attribute order or quoting.
const LEFTOVER = /http-equiv=["']?Content-Security-Policy/i;
// getAttribute, not a.href: an SVG <a> exposes href as an SVGAnimatedString, and new URL() then throws
// before preventDefault, so the browser follows the link.
const STAY = `<script>performance.setResourceTimingBufferSize(100000);document.addEventListener("click",function(e){var a=e.target&&e.target.closest&&e.target.closest("a[href]");if(!a||!a.getAttribute)return;var raw=a.getAttribute("href");if(raw&&new URL(raw,location.href).origin!==location.origin)e.preventDefault()},true)</script>`;
let pages = 0;
const skipped = [];
for (const entry of readdirSync(out, { withFileTypes: true, recursive: true })) {
  if (!entry.isFile() || !entry.name.endsWith(".html")) continue;
  const file = join(entry.parentPath, entry.name);
  const html = readFileSync(file, "utf8");
  if (!META.test(html)) {
    if (html.includes("Content-Security-Policy")) skipped.push(file);
    continue;
  }
  const rewritten = html.replace(new RegExp(META.source, "g"), STAY);
  // A second CSP meta the pattern did not match (say, content before http-equiv) survives the replace:
  // the page would still block the rewritten scripts, so it is reported and left as it was.
  if (LEFTOVER.test(rewritten)) {
    skipped.push(file);
    continue;
  }
  writeFileSync(file, rewritten);
  pages += 1;
}
if (skipped.length > 0) {
  console.error(`instrumentable: ${skipped.length} page(s) still carry a CSP <meta> the pattern did not match:\n${skipped.join("\n")}`);
  // A half-instrumented copy is of no use to the run: take it away, so there is nothing to serve.
  rmSync(out, { recursive: true, force: true });
  process.exit(1);
}
if (pages === 0) {
  console.error(`instrumentable: no page under ${built} carries a CSP <meta>; has the build changed how it sets the policy?`);
  rmSync(out, { recursive: true, force: true });
  process.exit(1);
}
writeFileSync(MARKER, "CSP removed for a Bombadil run. Do not deploy this directory.\n");
console.log(`instrumentable: ${pages} page(s) copied from ${built} to ${out} without the CSP <meta> and with off-origin links switched off, for the Bombadil run only`);
