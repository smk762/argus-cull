import type { ScanSummary } from "./types";

// After a delete or a move the curator recounts the scan: it regroups near-duplicates, recounts identities and
// totals, and saves the result. The page does not repeat those rules. It drops the rows at once, so the grid
// answers the click, then takes the curator's own summary.

/** *current* without the rows in *gone*. Its counts stay as they were until the curator's recount arrives. */
export function withoutRows(current: ScanSummary | null, scanId: string, gone: ReadonlySet<string>): ScanSummary | null {
  if (!current || current.scan_id !== scanId) return current;
  const results = current.results.filter((item) => !gone.has(item.rel_path));
  return results.length === current.results.length ? current : { ...current, results };
}

/**
 * The curator's summary of the scan after a delete or a move, if that scan is still the one open. A row it still
 * lists from *gone* (an older curator keeps a moved file in its cache) stays out of the grid; the counts are the
 * curator's either way, so they match a reload.
 */
export function withRecount(current: ScanSummary | null, fresh: ScanSummary, gone: ReadonlySet<string>): ScanSummary | null {
  if (!current || current.scan_id !== fresh.scan_id) return current;
  const results = fresh.results.filter((item) => !gone.has(item.rel_path));
  return results.length === fresh.results.length ? fresh : { ...fresh, results };
}
