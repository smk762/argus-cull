import type { Metadata } from "next";

import { DocPageView } from "@/components/DocPageView";
import { DOC_PAGES } from "@/lib/docsLinks";
import { pageMetadata } from "@/lib/siteMetadata";

export const metadata: Metadata = pageMetadata("argus-curator docs · Argus Cull", "/docs/");

export default function DocsOverview() {
  return <DocPageView page={DOC_PAGES[0]} />;
}
