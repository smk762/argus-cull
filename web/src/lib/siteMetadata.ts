import type { Metadata } from "next";

import { staticDemo } from "./demo";

const SITE_NAME = "Dragonhound Labs";
// Absolute origin for og:image and the canonical URL (`make pages` sets it for cull.dragonhound.dev).
// Unset, Next would resolve the image against localhost, so the share image is only emitted when the
// origin is known.
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL;
const OG_IMAGE = {
  url: "/og.png",
  width: 1200,
  height: 630,
  alt: "Argus Cull in dark mode: a grid of synthetic portraits with quality, nude and age scores; frames a SingGuard policy flagged are pixelated behind a veil naming the rule",
};

export const DESCRIPTION = "See which images argus-curator would keep for a training set, and download the paths a script should act on.";
export const DEMO_DESCRIPTION =
  "Argus Cull, the content-safety screening demo for argus-curator: NudeNet, MiVOLO ages and SingGuard policies, replayed from a recorded scan.";

/** The page's own label, then the app's name: "Docs · Argus Cull demo". No label: the home page's title. */
export function siteTitle(label?: string): string {
  if (!label) return staticDemo() ? "Argus Cull demo · Dragonhound Labs" : "Argus Cull";
  return `${label} · ${staticDemo() ? "Argus Cull demo" : "Argus Cull"}`;
}

/**
 * Title, description, canonical and share-card metadata for one page. Next merges `openGraph` and
 * `twitter` shallowly, so a page that only set its title would inherit the layout's og:url ("/").
 * `path` is the page's own path with its trailing slash (the static export's URLs end in one).
 */
export function pageMetadata(title: string, path: string, description = staticDemo() ? DEMO_DESCRIPTION : DESCRIPTION): Metadata {
  return {
    title,
    description,
    ...(SITE_URL && { metadataBase: new URL(SITE_URL), alternates: { canonical: path } }),
    openGraph: {
      type: "website",
      siteName: SITE_NAME,
      title,
      description,
      ...(SITE_URL && { url: path, images: [OG_IMAGE] }),
    },
    twitter: {
      card: SITE_URL ? "summary_large_image" : "summary",
      title,
      description,
      ...(SITE_URL && { images: [{ url: OG_IMAGE.url, alt: OG_IMAGE.alt }] }),
    },
  };
}
