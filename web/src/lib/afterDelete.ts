import type { ScanSummary } from "./types";

// After a delete or a move the curator recounts the scan: it regroups near-duplicates, recounts identities and
// totals, and saves the result. The page drops the rows at once, with provisional counts read off the rows it still
// holds, then takes the curator's own summary. Only that recount decides the duplicate groups and identities.

/** Totals read off *results*' own flags: provisional, until the curator's recount replaces them. */
function rowCounts(results: ScanSummary["results"]): Pick<ScanSummary, "total" | "passed" | "rejected" | "duplicates"> {
  const passed = results.filter((item) => item.passed);
  return { total: results.length, passed: passed.length, rejected: results.length - passed.length, duplicates: passed.filter((item) => item.is_duplicate).length };
}

/** *current* without the rows in *gone*, its counts read off the rows left until the curator's recount arrives. */
export function withoutRows(current: ScanSummary | null, scanId: string, gone: ReadonlySet<string>): ScanSummary | null {
  if (!current || current.scan_id !== scanId) return current;
  const results = current.results.filter((item) => !gone.has(item.rel_path));
  return results.length === current.results.length ? current : { ...current, results, ...rowCounts(results) };
}

/**
 * The curator's summary of the scan after a delete or a move, if that scan is still the one open. A row it still
 * lists from *gone* (an older curator keeps a moved file in its cache) stays out of the grid, and the counts are then
 * read off the rows shown, so the header never counts a tile that is not there.
 */
export function withRecount(current: ScanSummary | null, fresh: ScanSummary, gone: ReadonlySet<string>): ScanSummary | null {
  if (!current || current.scan_id !== fresh.scan_id) return current;
  const results = fresh.results.filter((item) => !gone.has(item.rel_path));
  return results.length === fresh.results.length ? fresh : { ...fresh, results, ...rowCounts(results) };
}

/**
 * The recounts in flight for the open scan. Each delete starts one; a response older than one already applied is
 * dropped, so the last delete's counts stand. The removed paths are kept only while a recount is in flight: once the
 * newest has settled, a reload or rescan that lists a path again is believed.
 */
export class Recounts {
  private scanId: string | null = null;
  private pending = new Set<string>();
  private issued = 0;
  private applied = 0;

  /** A delete or move of *paths* from *scanId*: the ticket for its recount. */
  begin(scanId: string, paths: Iterable<string>): { seq: number; gone: ReadonlySet<string> } {
    if (this.scanId !== scanId) {
      this.scanId = scanId;
      this.pending = new Set();
    }
    for (const path of paths) this.pending.add(path);
    this.issued += 1;
    return { seq: this.issued, gone: this.pending };
  }

  /** Whether recount *seq* may be applied: false when a newer one already was. */
  accept(seq: number): boolean {
    if (seq < this.applied) return false;
    this.applied = seq;
    return true;
  }

  /** Recount *seq* has answered or failed. Once the newest has, nothing is in flight. */
  settle(seq: number): void {
    if (seq === this.issued) this.pending = new Set();
  }
}
