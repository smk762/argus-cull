// Bombadil specification for the static demo (`npm run build:pages`: the recorded tape, no curator;
// argus-cull#192). argus-ci's reusable bombadil.yml runs it on every PR (.github/workflows/ci.yml, job
// `bombadil`): Bombadil drives a browser around out/ at random (clicks, typing, scrolling, back/reload)
// for a minute (45 minutes a night) and checks every property below in each state it reaches.
//
// Locally, after `npm run build:pages && node bombadil/instrumentable.mjs out` (without the second step the
// page's CSP refuses Bombadil's rewritten scripts and it never leaves its loading line), serve out/ on :4173
// and run:
//
//   docker run --rm --network host -v "$PWD":/w -w /w antithesishq/bombadil:0.7.10 \
//     browser test --headless --no-sandbox --exit-on-violation --time-limit 3m \
//     --output-path /w/bombadil-output http://127.0.0.1:4173/ bombadil/spec.ts
//
// (or `npx bombadil browser test …`, which needs a local Chrome.) A violation exits 2 and prints a
// `--reproduce` command.
//
// Only point this at the static demo: random clicks press any Delete, Export or Purge a live curator
// offers. The demo shows those controls switched off, and `destructiveControlsOff` holds it to that.
//
// The extractor runs inside the page, so it is self-contained (no module-scope helpers) and returns JSON.

import { always, eventually, now } from "@antithesishq/bombadil";
import { actions, extract, registerCustomAction, weighted } from "@antithesishq/bombadil/browser";
import { isAction } from "@antithesishq/bombadil/actions";
import { defaultActions } from "@antithesishq/bombadil/browser/defaults";
// The .ts is needed: Bombadil resolves a relative import only by its full file name.
import { staysOnDemoOrigin } from "./origin.ts";

// Uncaught exceptions, unhandled rejections, console errors and HTTP 4xx/5xx: the static demo should
// produce none. A call the demo can't make rejects with NotInDemo, so every such call must be caught
// and shown, never left unhandled. The CSP is not in force in this run (instrumentable.mjs takes it
// out), so a CSP violation is not among them: src/lib/csp.test.ts and scripts/check-static.mjs hold the policy.
export {
  noConsoleErrors,
  noHttpErrorCodes,
  noUncaughtExceptions,
  noUnhandledPromiseRejections,
} from "@antithesishq/bombadil/browser/defaults/properties";

const page = extract((state) => {
  const doc = state.document;
  const origin = state.window.location.origin;
  const path = state.window.location.pathname;
  const words = (node: Element | null | undefined) => (node?.textContent ?? "").replace(/\s+/g, " ").trim();
  // Literal patterns only. A RegExp built from `folder` is a non-literal pattern (ReDoS audit);
  // callers pass these three tape directories and nothing else.
  const frameId = (src: string | null, folder: string) => {
    const pattern =
      folder === "thumbs" ? /\/data-tape\/thumbs\/([0-9a-f]+)[-.]/
      : folder === "images" ? /\/data-tape\/images\/([0-9a-f]+)[-.]/
      : folder === "veils" ? /\/data-tape\/veils\/([0-9a-f]+)[-.]/
      : null;
    return pattern?.exec(src ?? "")?.[1] ?? null;
  };
  const isPhoto = (src: string | null) => frameId(src, "thumbs") !== null || frameId(src, "images") !== null;

  // Every veiled frame on screen: a grid tile, a People card or the photo dialog.
  const veils = Array.from(doc.querySelectorAll(".veil"));
  const slot = (veil: Element) => veil.closest("li") ?? veil.closest("dialog") ?? veil.parentElement ?? veil;
  const veilLeaks = veils.filter((veil) => {
    const mosaic = veil.querySelector(".veil-mosaic");
    // The demo's veil is the tape's own file. A canvas would be the live page's mosaic, drawn from the thumbnail.
    const fromTape = mosaic?.tagName === "IMG" && frameId(mosaic.getAttribute("src"), "veils") !== null;
    const photos = Array.from(slot(veil).querySelectorAll("img")).filter((img) => isPhoto(img.getAttribute("src")));
    return !fromTape || photos.length > 0;
  }).length;

  const tiles = Array.from(doc.querySelectorAll("main li")).filter((li) => li.querySelector('input[type="checkbox"]') && li.querySelector("button"));
  const chips = tiles.flatMap((li) => Array.from(li.querySelectorAll(".dh-badge")).map(words));

  const dialog = doc.querySelector("dialog[open]");
  const photoDialog = dialog?.querySelector("#photo-title") ? dialog : null;
  const dialogVeil = photoDialog?.querySelector(".veil") ?? null;
  const headline = dialogVeil ? words(dialogVeil.parentElement?.querySelector("p")) : null;
  const buttons = Array.from(doc.querySelectorAll("button"));

  // Frames held for good: rejected, or under 18 with exposure. A tile whose chip says Held, the dialog
  // whose veil says so. A frame held only until a check lands (still scanning, not checked by NudeNet)
  // is left out: a replay holds frames the page showed, and rightly fetched, a moment before.
  const WAITING = "Not checked by NudeNet";
  const heldIds = tiles
    .filter((li) => Array.from(li.querySelectorAll(".dh-badge")).some((chip) => words(chip) === "Held") && words(li.querySelector(".veil-reason-text")) !== WAITING)
    .map((li) => frameId(li.querySelector(".veil img")?.getAttribute("src") ?? null, "veils"));
  if (headline !== null && ["Held: not safety-checked", "Held: dropped before the slow checks", "Held: under 18 with exposure"].includes(headline)) {
    heldIds.push(frameId(dialogVeil?.querySelector("img")?.getAttribute("src") ?? null, "veils"));
  }
  // A browser keeps 250 resource entries by default and drops later ones in silence. Raise that early in each page
  // load, and report a buffer that filled (before or after), since a fetch past it would go unseen.
  const RESOURCE_BUFFER = 10_000;
  const buffered = state.window as unknown as { cullResourceBuffer?: number; cullRequestsDropped?: boolean };
  const resources = state.window.performance.getEntriesByType("resource");
  if (buffered.cullResourceBuffer === undefined) {
    // A browser with the default 250-entry cap stops at 250; more entries mean the buffer was already raised.
    buffered.cullRequestsDropped = resources.length === 250;
    state.window.performance.setResourceTimingBufferSize(RESOURCE_BUFFER);
    buffered.cullResourceBuffer = RESOURCE_BUFFER;
  }
  const requestsDropped = buffered.cullRequestsDropped === true || resources.length >= buffered.cullResourceBuffer;
  const requests = [...resources, ...state.window.performance.getEntriesByType("navigation")].map((entry) => entry.name);
  const heldFetched = heldIds.filter((id) => id !== null && requests.some((url) => frameId(url, "thumbs") === id || frameId(url, "images") === id)).length;

  // Apparent ages: the tile's age cell, the dialog's Age line and its Appearance rows in years.
  const ageLabels = [
    ...tiles.map((li) => words(li.querySelector("button .grid > span:nth-child(3) > span:nth-child(2)"))),
    ...Array.from(photoDialog?.querySelectorAll("dl > div") ?? []).filter((row) => words(row.querySelector("dt")) === "Age").map((row) => words(row.querySelector("dd"))),
    ...Array.from(photoDialog?.querySelectorAll("table td") ?? []).map(words).filter((cell) => /\byears\b/.test(cell)),
  ];
  const badAges = ageLabels.filter((label) => (label.match(/\d+(?:\.\d+)?(?=\s?(?:y\b|years\b))/g) ?? []).some((years) => !/^\d+\.\d$/.test(years)));

  const keepView = doc.querySelector<HTMLInputElement>('input[name="keep-view"]:checked')?.value ?? null;
  const selectedText = /(\d+) selected/.exec(words(doc.querySelector('main [role="group"][aria-label="Select"]')));
  const pages = /Page \d+ of (\d+)/.exec(words(doc.querySelector("main")));

  const outside = (url: string) => {
    try {
      const to = new URL(url, origin);
      return to.origin !== origin || to.pathname.startsWith("/api/");
    } catch {
      return true;
    }
  };

  return {
    path,
    veilLeaks,
    heldFetched,
    requestsDropped,
    heldCouldUnblur: headline?.startsWith("Held") === true && Array.from(photoDialog?.querySelectorAll("button") ?? []).some((button) => /^(Unblur|Blur)$/.test(words(button))),
    badAges,
    chips,
    // The keep set is on screen ("54 of 67 kept"), so every tile's chip reads from it.
    keepSetShown: /\d+ of \d+ kept/.test(words(doc.querySelector("main header p"))),
    keepView,
    selectedCount: selectedText ? Number(selectedText[1]) : null,
    ticked: tiles.filter((li) => li.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).length,
    onePage: pages !== null && pages[1] === "1",
    demoLabel: /Live demo/.test(words(doc.querySelector(".dh-strip .dh-strip-label"))),
    demoBadges: Array.from(doc.querySelectorAll(".dh-badge")).filter((badge) => ["Recorded", "Sample data"].includes(words(badge))).length,
    liveControls: buttons.filter((button) => /^(Delete|Confirm delete|Deleting|Export|Exporting|Purge)/.test(words(button)) && !button.disabled && button.getAttribute("aria-disabled") !== "true").map(words),
    exportDialog: dialog !== null && /^Export\b/.test(words(dialog.querySelector("h2"))),
    outsideRequests: requests.filter(outside),
  };
});

// CLAUDE.md "Must never happen": a veiled frame never requests its thumbnail or full view. Wherever a
// veil shows, the frame's slot holds the tape's veil file and no photo.
export const veiledFrameShowsOnlyItsVeil = always(() => page.current.veilLeaks === 0);

// A frame held for good (rejected, or under 18 with exposure) is one no setting or click lifts, so
// its thumbnail and full view are never fetched at all, at any point in this page load.
export const heldFrameNeverFetched = always(() => page.current.heldFetched === 0);

// The two checks on what was fetched read the browser's resource entries: they only hold while none was dropped.
export const everyRequestIsSeen = always(() => !page.current.requestsDropped);

// A photo dialog that says Held offers no Unblur.
export const heldDialogHasNoUnblur = always(() => !page.current.heldCouldUnblur);

// lib/years.ts: an age shows one decimal, cut off, so 17.96 never reads as 18.
export const agesShowOneDecimal = always(() => page.current.badAges.length === 0);

const CHIPS = ["Keep", "Held", "Veiled · Keep", "Left out", "Veiled: NudeNet", "Veiled: policy"];
// lib/veil.ts tileVerdict: the chip is one of these, never a raw reason or an empty badge.
export const tileChipsAreKnown = always(() => page.current.chips.every((chip) => CHIPS.includes(chip)));

// What the grid shows as kept is the keep set: under Display → Kept every tile is in it, under Left
// out none is. Download paths and (on a live curator) Export act on that same set.
export const keptViewShowsTheKeepSet = always(() => {
  const { keepSetShown, keepView, chips } = page.current;
  if (!keepSetShown || keepView === null || keepView === "all") return true;
  const kept = ["Keep", "Veiled · Keep"];
  return chips.every((chip) => kept.includes(chip) === (keepView === "kept"));
});

// "N selected" is what a batch action would take: never fewer than the ticked tiles on screen, and
// exactly those when the view fits one page. A tick can lag its count by a render, so a mismatch
// fails only if it is still there a second later.
const selectionAgrees = () => {
  const { selectedCount, ticked, onePage } = page.current;
  if (selectedCount === null) return true;
  return onePage ? ticked === selectedCount : ticked <= selectedCount;
};
export const selectedCountMatchesTicks = always(now(() => !selectionAgrees()).implies(eventually(selectionAgrees).within(1, "seconds")));

// lib/demo.ts OFF: Delete and Export show in the demo, switched off, with the reason. None is ever
// live, and the export form never opens.
export const destructiveControlsOff = always(() => page.current.liveControls.length === 0 && !page.current.exportDialog);

// The page says it is a demo (the family strip). Only the app page is checked: its links into /docs
// open a new tab, which the run does not follow, so the docs pages are never reached. The app also
// says what kind of data it shows,
// Recorded or Sample data, once the tape that says which has been read: the page holds a loading
// line until then, so a missing badge fails only if it is still missing five seconds later.
export const demoLabelPresent = always(() => page.current.demoLabel);
const badgeShown = () => page.current.path !== "/" || page.current.demoBadges >= 1;
export const demoBadgePresent = always(now(() => !badgeShown()).implies(eventually(badgeShown).within(5, "seconds")));

// The demo reads its own files only: nothing off this origin, nothing under /api/.
export const noRequestLeavesTheOrigin = always(() => page.current.outsideRequests.length === 0);

// Bombadil's default actions, minus clicks on links that leave this origin: the run never reaches
// the network. Bombadil would refuse the navigation anyway; this keeps it from spending steps there.
// staysOnDemoOrigin (./origin.ts) resolves the link against the origin the demo is served at.
const local = defaultActions.filter((action) => {
  if (!isAction(action, "Click")) return true;
  return staysOnDemoOrigin(action.Click.fingerprint.href);
});

// Display → All, Kept, Left out: radios hidden behind their labels, which Bombadil's clicks do not
// find. Without this the kept and left-out views, and the property about them, are never reached.
const keepView = registerCustomAction("keepView", async (document, _window, show: string) => {
  document.querySelector<HTMLInputElement>(`input[name="keep-view"][value="${show}"]`)?.click();
});

// While the tape loads the page offers nothing but the family strip's links, so a wait is always on
// offer: without it the run would stop there with no action to take.
export const demoActions = weighted([
  [18, local],
  [1, actions(() => [keepView("kept"), keepView("left-out"), keepView("all")])],
  [1, actions(() => ["Wait"])],
]);
