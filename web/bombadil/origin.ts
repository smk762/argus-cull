// The click filter of bombadil/spec.ts, in a module of its own so src/lib/bombadilSpec.test.ts runs this very
// function: spec.ts itself only loads inside Bombadil.
//
// The CI server and the local instructions both serve the demo at this origin. A string check
// (`/` or any `127.0.0.1` port) treats `/\\evil.example` and `http://127.0.0.1:8101` as local.
export const DEMO_ORIGIN = "http://127.0.0.1:4173";

/** Whether a click on a link to *href* stays on the served demo. No href is no navigation. */
export function staysOnDemoOrigin(href: string | null | undefined): boolean {
  if (!href) return true;
  try {
    return new URL(href, `${DEMO_ORIGIN}/`).origin === DEMO_ORIGIN;
  } catch {
    return false;
  }
}
