"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { cancelScan, deleteImages, exportScan, getCaptions, getCohorts, getDetectors, getDisplay, getGuardPolicies, getHealth, getImageDetail, getLabels, getScan, getScans, deleteCachedScan, purgeScans, putLabel, resetDemoLabels, scanFolder, ScanStopped, selectScan } from "@/lib/api";
import { LIGHTBOX_DEMO_URL, LIGHTBOX_REPO_URL, OFF, REPO_URL, staticDemo } from "@/lib/demo";
import { loadTape } from "@/lib/staticApi";
import type { Tape } from "@/lib/tape";
import { ASCENDING_SORTS, blurChecks, DEFAULT_BLUR, facesRan, filterByAge, filterByFaces, filterByKeep, folderLabel, isMinorExposed, mergeChunk, sortImages, type BlurPolicy, type FaceView, type GridSort, type KeepView, type SortDirection } from "@/lib/chunks";
import { autoTags, cohortStats, effectiveTags, EMPTY_COHORTS, filterByTag, type Caption, type CohortConfig } from "@/lib/cohorts";
import { downloadText } from "@/lib/download";
import { fetchMissingCaptions } from "@/lib/captionBatches";
import { scanToRefetch } from "@/lib/scanWatch";
import { LabelSaver, labelsForFolder, labelsJsonl, type ImageLabel, type LabelPatch } from "@/lib/labels";
import { DOCS } from "@/lib/docsLinks";
import { madeWith } from "@/lib/madeWith";
import { defaultExportDest, exportedAbsPathList, keptPathList, selectionJsonl } from "@/lib/paths";
import { filterByShield, pathsByShield, policiesRun, policyFlagCounts, policyStats, withOfficialNamed, withoutPolicies, type ShieldPick, type ShieldView } from "@/lib/policies";
import { runStats, runStatsFilename } from "@/lib/runStats";
import { templateFromSummary, templateFromView, viewWithTemplate, type ScanTemplate } from "@/lib/scanTemplate";
import { availability, guardBody, keepSetFor, selectBody } from "@/lib/select";
import { evaluateSubset } from "@/lib/subset";
import {
  PAGE_SIZE,
  type Detectors,
  type ExportMode,
  type ExportResult,
  type GuardPolicyInfo,
  type Health,
  type Progress,
  type ScanList,
  type ScanSummary,
  type SelectRequest,
  type SelectResult,
} from "@/lib/types";
import { Recounts, withoutRows, withRecount } from "@/lib/afterDelete";
import { mergeProgress } from "@/lib/progress";
import { withoutScan } from "@/lib/purge";
import { withFaceName, withFilter } from "@/lib/urlState";
import { veilFor, type Veil } from "@/lib/veil";
import { currentSearch, replaceView, serverSearch, subscribeUrl, viewFromSearch } from "@/lib/urlStore";

import { DemoBadge } from "./DemoBadge";
import { DemoProvenance } from "./DemoProvenance";
import { DocLink } from "./DocLink";
import { ExportDialog } from "./ExportDialog";
import { ExternalLink } from "./ExternalLink";
import { ThemeToggle } from "./ThemeToggle";
import { SubsetDialog } from "./SubsetDialog";
import packageJson from "../../package.json";

import { Filters } from "./Filters";
import { Tooltip } from "./Tooltip";
import { People } from "./People";
import { PhotoDialog } from "./PhotoDialog";
import { PhotoGrid } from "./PhotoGrid";
import { PolicyDialog } from "./PolicyDialog";
import { ProgressBar } from "./ProgressBar";
import { SetAgeOutcome } from "./ScanChecks";
import { ScanDialog } from "./ScanDialog";
import { ScansTable } from "./ScansTable";

/** The static demo build (make pages): data from the recorded tape, no curator, no API routes. */
const NO_CHECKS: readonly string[] = [];
const STATIC = staticDemo();
const LIGHTBOX_URL = STATIC ? LIGHTBOX_DEMO_URL : LIGHTBOX_REPO_URL;

function subscribeHydration(): () => void {
  return () => {};
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

const CULL_VERSION = packageJson.version;
const NO_POLICIES_OFF: string[] = [];
const DEMO_INTRO = "A content-safety screen for training images, on argus-curator: every frame stays blurred until its NudeNet, MiVOLO age and SingGuard policy results are in, and a frame the policy would not keep stays veiled.";

export function CullApp() {
  const hydrated = useSyncExternalStore(subscribeHydration, () => true, () => false);
  const search = useSyncExternalStore(subscribeUrl, currentSearch, serverSearch);
  const view = useMemo(() => viewFromSearch(search), [search]);
  const [tape, setTape] = useState<Tape | null>(null);
  const [tapeError, setTapeError] = useState<string | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [detectors, setDetectors] = useState<Detectors | null>(null);
  const [guardPolicies, setGuardPolicies] = useState<GuardPolicyInfo[] | null>(null);
  const [loadedLabels, setLabels] = useState<Map<string, ImageLabel>>(() => new Map());
  const [labelsFolder, setLabelsFolder] = useState<string | null>(null);
  const [labelSaver] = useState(() => new LabelSaver(putLabel));
  const [labelSaving, setLabelSaving] = useState(false);
  const [labelError, setLabelError] = useState<string | null>(null);
  const [policyOpen, setPolicyOpen] = useState(false);
  const [cohorts, setCohorts] = useState<CohortConfig>(EMPTY_COHORTS);
  const [cohortError, setCohortError] = useState<string | null>(null);
  const [captions, setCaptions] = useState<Map<string, Caption | null>>(() => new Map());
  const [captionError, setCaptionError] = useState<string | null>(null);
  const [tag, setTag] = useState<string | null>(null);
  // The scan form, when open: what it starts filled with, and the scan it was filled from.
  const [scanForm, setScanForm] = useState<{ template: ScanTemplate; from: string | null } | null>(null);
  const [rerunning, setRerunning] = useState<string | null>(null);
  // The scan as the curator returned it. Most of the page reads `summary`, which leaves out policies switched off in the sidebar.
  const [curatorSummary, setSummary] = useState<ScanSummary | null>(null);
  // The curator's recounts after deletes and moves, newest first, and the rows they keep out while in flight.
  const recounts = useRef(new Recounts());
  // An unnamed official verdict takes the config's policy name, so verdicts and the policy list agree.
  const rawSummary = useMemo(() => (curatorSummary ? withOfficialNamed(curatorSummary) : null), [curatorSummary]);
  const [policyOff, setPolicyOff] = useState<{ scanId: string; off: string[] } | null>(null);
  // Switched-off policies belong to one scan; opening another starts with every policy on.
  const offPolicies = policyOff && policyOff.scanId === rawSummary?.scan_id ? policyOff.off : NO_POLICIES_OFF;
  const summary = useMemo(() => (rawSummary ? withoutPolicies(rawSummary, offPolicies) : null), [rawSummary, offPolicies]);
  // Labels follow the scanned folder, not the scan, so they survive a rescan under other policies.
  const scanFolderPath = summary?.folder ?? null;
  // Until this folder's labels load (or if they fail to), none apply: never the last folder's overrides.
  const labels = labelsForFolder(loadedLabels, labelsFolder, scanFolderPath);
  const allPolicies = useMemo(() => policiesRun(rawSummary), [rawSummary]);
  const policyFlags = useMemo(() => policyFlagCounts(rawSummary?.results ?? []), [rawSummary]);
  const [selection, setSelection] = useState<SelectResult | null>(null);
  // The request `selection` answered, so Run stats names the filters behind its keep set, not the ones on screen now.
  const selectionRequest = useRef<SelectRequest | null>(null);
  const [progress, setProgress] = useState<Progress[] | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanList, setScanList] = useState<ScanList | null>(null);
  const [stopping, setStopping] = useState(false);
  const [purging, setPurging] = useState(false);
  const [forgetting, setForgetting] = useState<string | null>(null);
  const [pendingChecks, setPendingChecks] = useState<string[]>([]);
  /** Policies this tab's running scan asked SingGuard for. Its partial summary names none until the scan ends. */
  const [scanPolicies, setScanPolicies] = useState<string[]>([]);
  const [blur, setBlur] = useState<BlurPolicy>(DEFAULT_BLUR);
  const [unblurNsfw, setUnblurNsfw] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<Progress | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportResult, setExportResult] = useState<ExportResult | null>(null);

  useEffect(() => {
    if (!STATIC) return;
    let cancel = false;
    loadTape()
      .then(({ tape: loaded }) => {
        if (!cancel) setTape(loaded);
      })
      .catch((err: unknown) => {
        if (!cancel) setTapeError(err instanceof Error ? err.message : "Could not read the data tape.");
      });
    return () => {
      cancel = true;
    };
  }, []);

  useEffect(() => {
    let cancel = false;
    getDisplay()
      .then((body: BlurPolicy) => {
        if (!cancel) setBlur(body);
      })
      .catch(() => {
        // The defaults still lift the blur at 0.25 and re-apply it on a policy issue.
      });
    return () => {
      cancel = true;
    };
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    let cancel = false;
    getCohorts()
      .then((body) => {
        if (cancel) return;
        setCohorts({ scene_min_conf: body.scene_min_conf, tags: body.tags });
        setCohortError(body.error);
      })
      .catch((err: unknown) => {
        if (!cancel) setCohortError(err instanceof Error ? err.message : "Could not read cohorts.json.");
      });
    return () => {
      cancel = true;
    };
  }, [hydrated]);

  // Captions are only fetched when a rule reads them, for the images not asked about yet.
  const wantsCaptions = cohorts.tags.some((rule) => rule.captions.length > 0);
  const captionsAsked = useRef<Set<string>>(new Set());
  const resultPaths = summary?.results ?? [];
  useEffect(() => {
    if (!wantsCaptions || captionError) return;
    // No cancel on re-run: a batch in flight when more results stream in is still applied (see fetchMissingCaptions).
    fetchMissingCaptions(
      resultPaths.map((image) => image.abs_path),
      captionsAsked.current,
      getCaptions,
      (found) =>
        setCaptions((current) => {
          const next = new Map(current);
          for (const [abs, caption] of Object.entries(found)) next.set(abs, caption);
          return next;
        }),
    ).catch((err: unknown) => setCaptionError(err instanceof Error ? err.message : "Could not read captions."));
    // resultPaths is a new array each render; the length and scan are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsCaptions, captionError, summary?.scan_id, resultPaths.length]);

  useEffect(() => {
    if (!hydrated) return;
    let cancel = false;
    async function loadStatus() {
      try {
        const body = await getHealth();
        if (cancel) return;
        setHealth((current) => (sameJson(current, body) ? current : body));
        setHealthError(null);
      } catch (err: unknown) {
        if (cancel) return;
        setHealth(null);
        setHealthError(err instanceof Error ? err.message : "Curator is not reachable.");
      }
      try {
        const body = await getDetectors();
        if (!cancel) setDetectors((current) => (sameJson(current, body) ? current : body));
      } catch {
        if (!cancel) setDetectors(null);
      }
      try {
        const body = await getGuardPolicies();
        if (cancel) return;
        const next = body?.policies ?? null;
        setGuardPolicies((current) => (sameJson(current, next) ? current : next));
      } catch {
        if (!cancel) setGuardPolicies(null);
      }
    }
    void loadStatus();
    // The tape does not change while the page is open.
    const timer = STATIC ? undefined : window.setInterval(() => void loadStatus(), 8000);
    return () => {
      cancel = true;
      window.clearInterval(timer);
    };
  }, [hydrated]);

  const sourceReady = health?.status === "ok" && Boolean(health.source_root);
  const seenFolder = useRef<string | null>(null);

  useEffect(() => {
    if (!hydrated) return;
    if (seenFolder.current === null) {
      seenFolder.current = view.folder;
      return;
    }
    if (seenFolder.current === view.folder) return;
    seenFolder.current = view.folder;
    setSummary(null);
    setSelection(null);
    setExportOpen(false);
    setExportResult(null);
    setExportError(null);
  }, [hydrated, view.folder]);

  // What the /scans poll below needs to know about the page, without restarting on every change.
  const latest = useRef({ scan: view.scan, scanning });
  useEffect(() => {
    latest.current = { scan: view.scan, scanning };
  }, [view.scan, scanning]);

  useEffect(() => {
    if (!hydrated || !sourceReady) return;
    let cancel = false;
    const load = () => {
      getScans()
        .then((body) => {
          if (cancel || !body) return;
          setScanList(body);
          // A scan stopped or purged from another tab is gone from the curator:
          // let go of it here too, instead of asking for it and showing "unknown scan_id".
          const { scan, scanning: busy } = latest.current;
          if (!scan || busy) return;
          const known = body.active?.scan_id === scan || body.scans.some((row) => row.scan_id === scan);
          if (known) return;
          setSummary(null);
          setSelection(null);
          setPendingChecks([]);
          replaceView(withoutScan(viewFromSearch(currentSearch())));
        })
        .catch(() => {
          // The list is an aid. A curator that predates it leaves the page usable.
        });
    };
    load();
    const timer = STATIC ? undefined : window.setInterval(load, 2000);
    return () => {
      cancel = true;
      window.clearInterval(timer);
    };
  }, [hydrated, sourceReady]);

  useEffect(() => {
    if (!hydrated || scanning || !view.scan || summary?.scan_id === view.scan) return;
    let cancel = false;
    getScan(view.scan)
      .then((body) => {
        if (cancel) return;
        setSummary(body);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancel) setError(err instanceof Error ? err.message : "Could not load that scan.");
      });
    return () => {
      cancel = true;
    };
  }, [hydrated, scanning, view.scan, summary?.scan_id]);

  // Demo: the detail view's score breakdown and boxes live in detail/<id>.json; put them back when a photo opens.
  const openPath = view.photo;
  // Paths whose detail was put back since the last replay: a detail with no score_breakdown would otherwise refetch on every summary change.
  const detailFilled = useRef(new Set<string>());
  useEffect(() => {
    if (scanning) detailFilled.current.clear();
    if (!STATIC || !openPath || scanning) return;
    const image = rawSummary?.results.find((item) => item.rel_path === openPath);
    if (!image || image.score_breakdown || detailFilled.current.has(openPath)) return;
    let cancel = false;
    getImageDetail(image).then((full) => {
      if (cancel || full === image) return;
      detailFilled.current.add(full.rel_path);
      setSummary((current) => (current ? { ...current, results: current.results.map((item) => (item.rel_path === full.rel_path ? full : item)) } : current));
    }).catch(() => {
      // No detail on the tape for this frame: show it without, and do not refetch on every summary change.
      if (!cancel) detailFilled.current.add(image.rel_path);
    });
    return () => {
      cancel = true;
    };
  }, [openPath, rawSummary, scanning]);

  const activeScanId = scanList?.active?.scan_id ?? null;
  // The running scan this tab is polling, so the poll's end can fetch the finished summary.
  const watchedScan = useRef<string | null>(null);
  useEffect(() => {
    if (!activeScanId || scanning || view.scan !== activeScanId) {
      const finished = scanToRefetch(watchedScan.current, activeScanId, view.scan, scanning);
      watchedScan.current = null;
      if (!finished) return;
      let cancel = false;
      getScan(finished)
        .then((body) => {
          if (!cancel) setSummary(body);
        })
        .catch(() => {
          // The load effect and the next visit still read it; a missed refresh only leaves the partial summary.
        });
      return () => {
        cancel = true;
      };
    }
    watchedScan.current = activeScanId;
    let cancel = false;
    const refresh = () => {
      getScan(activeScanId)
        .then((body) => {
          if (!cancel) setSummary(body);
        })
        .catch(() => {
          // The first batches may not be on disk yet.
        });
    };
    refresh();
    const timer = window.setInterval(refresh, 2000);
    return () => {
      cancel = true;
      window.clearInterval(timer);
    };
  }, [activeScanId, scanning, view.scan]);

  const gates = useMemo(() => availability(detectors, summary), [detectors, summary]);

  useEffect(() => {
    if (!summary || !detectors || scanning) return;
    let cancel = false;
    const request = selectBody(view.filter, availability(detectors, summary), summary);
    selectScan(summary.scan_id, request)
      .then((body) => {
        if (cancel) return;
        selectionRequest.current = request;
        setSelection(body);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancel) setError(err instanceof Error ? err.message : "Could not apply the filter.");
      });
    return () => {
      cancel = true;
    };
  }, [summary, detectors, view.filter, scanning]);

  // `selection` outlives a change of scan until the new keep set lands; read it through `keepSet`.
  const keepSet = keepSetFor(selection, summary?.scan_id);
  const reasons = useMemo(() => (keepSet ? new Map(keepSet.rows.map((row) => [row.rel_path, row.keep_reason])) : null), [keepSet]);

  const [sort, setSort] = useState<GridSort>("scanned");
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");
  const [ageFrom, setAgeFrom] = useState<number | null>(null);
  const [ageTo, setAgeTo] = useState<number | null>(null);
  const [faceView, setFaceView] = useState<FaceView>("all");
  const [shieldView, setShieldView] = useState<ShieldView>("all");
  const keepView: KeepView = view.show;
  const [subsetOpen, setSubsetOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [batchDeleting, setBatchDeleting] = useState(false);
  const [batchError, setBatchError] = useState<string | null>(null);
  // A selection is a set of rel paths, which repeat across folders and rescans: another scan or
  // folder starts with nothing selected, so Delete selected never reaches files picked elsewhere.
  const selectionScope = `${summary?.scan_id ?? ""}\0${summary?.folder ?? ""}`;
  const [selectedScope, setSelectedScope] = useState(selectionScope);
  if (selectedScope !== selectionScope) {
    setSelectedScope(selectionScope);
    setSelected(new Set());
    setDeleteConfirm(false);
    setBatchError(null);
  }

  const visible = useMemo(() => {
    const results = summary?.results ?? [];
    if (view.view === "people" && view.cluster) {
      return results.filter((image) => image.primary_face_cluster === view.cluster);
    }
    if (view.view === "people") return [];
    return results;
  }, [summary, view.view, view.cluster]);
  // Automatic tags from scene and caption, then the tags that count once a label has its own list.
  const auto = useMemo(() => {
    const out = new Map<string, string[]>();
    for (const image of summary?.results ?? []) out.set(image.rel_path, autoTags(image, captions.get(image.abs_path), cohorts));
    return out;
  }, [summary, captions, cohorts]);
  const tags = useMemo(() => {
    const out = new Map<string, string[]>();
    for (const [rel, list] of auto) out.set(rel, effectiveTags(list, labels.get(rel)));
    return out;
  }, [auto, labels]);
  const tagOptions = useMemo(() => cohorts.tags.map((rule) => rule.tag).filter((name) => visible.some((image) => (tags.get(image.rel_path) ?? []).includes(name))), [cohorts, visible, tags]);
  const shieldOverride = useCallback((rel: string) => labels.get(rel)?.override ?? null, [labels]);
  const viewed = useMemo(
    () => filterByTag(filterByShield(filterByFaces(filterByAge(visible, ageFrom, ageTo), faceView), shieldView, shieldOverride), tags, tag),
    [visible, ageFrom, ageTo, faceView, shieldView, shieldOverride, tags, tag],
  );
  const facesKnown = useMemo(() => facesRan(summary), [summary]);
  const gallery = useMemo(() => sortImages(filterByKeep(viewed, reasons, keepView), sort, sortDirection, shieldOverride), [viewed, reasons, keepView, sort, sortDirection, shieldOverride]);
  const keepCounts = useMemo(() => {
    if (!reasons) return null;
    let kept = 0;
    for (const image of viewed) if (reasons.get(image.rel_path) === "") kept += 1;
    return { kept, leftOut: viewed.length - kept };
  }, [viewed, reasons]);
  const subset = useMemo(() => (summary && reasons ? evaluateSubset(summary, reasons, view.filter.minScore) : null), [summary, reasons, view.filter.minScore]);
  const policyNames = useMemo(() => policiesRun(summary), [summary]);
  // While this tab's scan runs, its tiles show the policies it asked for, so a verdict still to come reads as queued.
  const gridPolicies = scanning && scanPolicies.length > 0 ? scanPolicies.filter((name) => !offPolicies.includes(name)) : policyNames;
  const stats = useMemo(() => policyStats(viewed, labels, policyNames), [viewed, labels, policyNames]);
  // Cohorts compare against the rest of the view, so they are read before the tag filter narrows it.
  const cohortBase = useMemo(
    () => filterByShield(filterByFaces(filterByAge(visible, ageFrom, ageTo), faceView), shieldView, shieldOverride),
    [visible, ageFrom, ageTo, faceView, shieldView, shieldOverride],
  );
  const cohortsInView = useMemo(() => cohortStats(cohortBase, tags, cohorts, policyNames), [cohortBase, tags, cohorts, policyNames]);
  const labelledInView = useMemo(() => viewed.filter((image) => labels.get(image.rel_path)?.expect != null).length, [viewed, labels]);

  useEffect(() => {
    if (!scanFolderPath) return;
    if (scanFolderPath === labelsFolder) return;
    let cancel = false;
    getLabels(scanFolderPath)
      .then((file) => {
        if (cancel) return;
        setLabels(new Map(Object.entries(file.labels)));
        setLabelsFolder(scanFolderPath);
        setLabelError(null);
      })
      .catch((err: unknown) => {
        if (!cancel) setLabelError(err instanceof Error ? err.message : "Could not load labels.");
      });
    return () => {
      cancel = true;
    };
  }, [scanFolderPath, labelsFolder]);

  async function saveLabel(relPath: string, patch: LabelPatch | null) {
    if (!scanFolderPath) return;
    setLabelSaving(true);
    setLabelError(null);
    try {
      const file = await labelSaver.save(scanFolderPath, relPath, patch, labels.get(relPath) ?? null);
      setLabels(new Map(Object.entries(file.labels)));
      setLabelsFolder(scanFolderPath);
    } catch (err: unknown) {
      setLabelError(err instanceof Error ? err.message : "Could not save the label.");
    } finally {
      setLabelSaving(false);
    }
  }

  async function resetLabels() {
    if (!scanFolderPath) return;
    setLabelError(null);
    try {
      const file = await resetDemoLabels(scanFolderPath);
      setLabels(new Map(Object.entries(file.labels)));
      setLabelsFolder(scanFolderPath);
    } catch (err: unknown) {
      setLabelError(err instanceof Error ? err.message : "Could not reset the labels.");
    }
  }

  function downloadLabels() {
    if (!summary) return;
    const absPaths = new Map(summary.results.map((image) => [image.rel_path, image.abs_path]));
    downloadText("guard-labels.jsonl", labelsJsonl(summary.folder, labels, absPaths, tags), "application/x-ndjson");
  }
  const displayBlur = useMemo(() => ({ ...blur, unblurNsfw }), [blur, unblurNsfw]);
  const flagged = useMemo(() => gallery.filter((image) => isMinorExposed(image)).map((image) => image.rel_path), [gallery]);

  const pages = Math.max(1, Math.ceil(gallery.length / PAGE_SIZE) || 1);
  const page = Math.min(view.page, pages);

  const scanBusy = scanning || Boolean(scanList?.active);
  // The scan on screen is the one still running, here or in another tab.
  const liveScan = scanning || Boolean(scanList?.active && (!summary || summary.scan_id === scanList.active.scan_id));
  const canScan = sourceReady && !scanBusy;
  const prefilterOffered = Boolean(health?.prefilter);

  const onScan = useCallback(async (template: ScanTemplate) => {
    if (!sourceReady || scanning || scanList?.active) return;
    setScanForm(null);
    setScanning(true);
    setError(null);
    setProgress([{ phase: "starting", done: 0, total: 0 }]);
    setPendingChecks([]);
    setSelection(null);
    setSummary(null);
    // The form's choices go into the URL first, so the link shares the scan as it was asked for.
    replaceView(viewWithTemplate(viewFromSearch(currentSearch()), template));
    let announced = false;
    try {
      const live = await getDetectors();
      setDetectors(live);
      const asked = guardBody(live, template.policy);
      setScanPolicies(asked.enabled && asked.policy ? [asked.policy, ...(asked.variants ?? [])] : []);
      const next = await scanFolder(
        template.folder,
        live,
        template.policy,
        { withGarments: template.withGarments, setAge: template.setAge, readBodies: template.readBodies, drops: template.drops, prefilter: prefilterOffered, cropWatermarks: template.cropWatermarks, cropMaxCut: template.cropMaxCut },
        (event) => {
          setProgress((current) => mergeProgress(current ?? [], event));
          // Curator 0.5.1 says on every progress event which checks are still running.
          if (event.pending_checks) setPendingChecks(event.pending_checks);
        },
        (chunk) => {
          setProgress((current) => mergeProgress(current ?? [], { phase: chunk.phase, done: chunk.done, total: chunk.total }));
          setPendingChecks(chunk.pending_checks ?? []);
          setSummary((current) => mergeChunk(current, chunk));
          if (!announced) {
            announced = true;
            // Filters may have changed since the click, so read the view back from the URL.
            replaceView({ ...viewFromSearch(currentSearch()), scan: chunk.scan_id, page: 1, photo: null });
            void getScans().then((body) => {
              if (body) setScanList(body);
            });
          }
        },
      );
      setSummary(next);
      setPendingChecks([]);
      // Keep the page the user reached while batches were streaming in.
      const current = viewFromSearch(currentSearch());
      replaceView({ ...current, scan: next.scan_id, page: announced ? current.page : 1, photo: announced ? current.photo : null });
    } catch (err: unknown) {
      if (err instanceof ScanStopped) {
        // Stopped on purpose, here or from another tab: the curator dropped
        // the partial summary, so the page lets go of it too.
        setSummary(null);
        setSelection(null);
        setPendingChecks([]);
        replaceView(withoutScan(viewFromSearch(currentSearch())));
      } else {
        setError(err instanceof Error ? err.message : "Scan failed.");
      }
    } finally {
      setScanning(false);
      setScanPolicies([]);
      setStopping(false);
      setProgress(null);
      void getScans().then((body) => {
        if (body) setScanList(body);
      });
    }
  }, [sourceReady, scanning, scanList?.active, prefilterOffered]);

  const root = health?.source_root ?? null;

  /** Demo: replay the recorded scan the way a live one streams in, so each frame's blur waits for its own scores. */
  const replay = useCallback(async () => {
    if (!tape || !detectors) return;
    const recorded = await getScan(tape.scans.scans[0].scan_id);
    void onScan(templateFromSummary(recorded, health?.source_root ?? null, detectors));
  }, [tape, detectors, health?.source_root, onScan]);
  const replayed = useRef(false);
  useEffect(() => {
    // A first visit replays the scan; a link that names it (or a reload after the replay) opens it scored.
    if (!STATIC || replayed.current || !hydrated || !tape || !detectors || !sourceReady || view.scan) return;
    replayed.current = true;
    void replay();
  }, [hydrated, tape, detectors, sourceReady, view.scan, replay]);

  /** Open the form empty, filled from the URL: a shared link shows what it would scan. */
  function openScanForm() {
    setScanForm({ template: templateFromView(view, detectors), from: null });
  }

  /** Open the form filled the way a finished scan ran, so the next run differs only in what the viewer changes. */
  async function openRerun(scanId: string) {
    setRerunning(scanId);
    setError(null);
    try {
      // The raw scan: a rerun runs every policy the scan ran, whatever is switched off here.
      const body = rawSummary?.scan_id === scanId ? rawSummary : await getScan(scanId);
      setScanForm({ template: templateFromSummary(body, root, detectors), from: folderLabel(body.folder, root).label });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not read that scan's parameters.");
    } finally {
      setRerunning(null);
    }
  }

  /** The Run stats JSON for the scan on screen: the button's download, and the copy an export writes beside its manifest. */
  const active = scanList?.active ?? null;
  const running = scanning ? pendingChecks : active && active.scan_id === summary?.scan_id ? active.pending_checks : NO_CHECKS;
  /** The checks each frame's blur waits on, with a hold on any frame NudeNet missed. */
  const pending = useMemo(() => blurChecks(running, summary, detectors), [running, summary, detectors]);
  function currentRunStats() {
    if (!summary) return null;
    return runStats(summary, keepSet, labels, tags, cohorts, policyNames, new Date(), {
      curatorVersion: health?.version ?? null,
      cullVersion: CULL_VERSION,
      filters: selectionRequest.current,
      blur,
      pending,
      faceNames: view.faceNames,
      policiesOff: offPolicies,
    });
  }

  function downloadRunStats() {
    const stats = currentRunStats();
    if (!summary || !stats) return;
    downloadText(runStatsFilename(summary, offPolicies), JSON.stringify(stats, null, 2), "application/json");
  }

  const scanControl = Boolean(health?.scan_control);
  const deleteAny = Boolean(health?.delete_any);
  // The bar for our own scan, or for the one running in another tab when that is the scan on screen.
  const liveProgress: Progress | readonly Progress[] | null =
    progress ?? (scanList?.active && (!summary || summary.scan_id === scanList.active.scan_id) ? scanList.active : null);

  // The id of our own scan is only known once the first chunk lands, so ask
  // the curator which scan is running rather than guessing.
  const onStop = useCallback(async () => {
    setStopping(true);
    setError(null);
    try {
      const list = await getScans();
      const id = list?.active?.scan_id;
      if (!id) return;
      await cancelScan(id);
      if (list?.active) setScanList({ ...list, active: { ...list.active, cancelling: true } });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not stop the scan.");
    } finally {
      // Our own stream ends with the stop; another tab's shows up on the next /scans poll.
      if (!scanning) setStopping(false);
    }
  }, [scanning]);

  const onPurge = useCallback(async () => {
    setPurging(true);
    setError(null);
    try {
      await purgeScans();
      // Our own scan's stream, if one was running, ends with ScanStopped and
      // clears the summary; a cached scan on screen goes here.
      if (!scanning) {
        setSummary(null);
        setSelection(null);
        setPendingChecks([]);
        replaceView(withoutScan(viewFromSearch(currentSearch())));
      }
      const body = await getScans();
      if (body) setScanList(body);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not purge the scans.");
    } finally {
      setPurging(false);
    }
  }, [scanning]);

  const onForget = useCallback(async (scanId: string) => {
    setForgetting(scanId);
    setError(null);
    try {
      await deleteCachedScan(scanId);
      // The scan on screen was the one removed: let go of it the way a purge does.
      if (latest.current.scan === scanId) {
        setSummary(null);
        setSelection(null);
        setPendingChecks([]);
        replaceView(withoutScan(viewFromSearch(currentSearch())));
      }
      const body = await getScans();
      if (body) setScanList(body);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not remove that scan.");
    } finally {
      setForgetting(null);
    }
  }, []);

  const photo = summary?.results.find((image) => image.rel_path === view.photo) ?? null;
  const photoIndex = photo ? gallery.findIndex((image) => image.rel_path === photo.rel_path) : -1;
  const previousPhoto = photoIndex > 0 ? gallery[photoIndex - 1] : null;
  const nextPhoto = photoIndex >= 0 && photoIndex < gallery.length - 1 ? gallery[photoIndex + 1] : null;

  function openPhoto(relPath: string) {
    const index = gallery.findIndex((image) => image.rel_path === relPath);
    replaceView({ ...view, photo: relPath, page: index >= 0 ? Math.floor(index / PAGE_SIZE) + 1 : view.page });
  }

  function dropDeleted(scanId: string, paths: string[]) {
    const gone = new Set(paths);
    const ticket = recounts.current.begin(scanId, paths);
    setSummary((current) => withoutRows(current, scanId, gone));
    // Totals, duplicate groups and identities are the curator's to recount: take its summary, so they match a reload.
    getScan(scanId)
      .then((fresh) => {
        if (recounts.current.accept(ticket.seq)) setSummary((current) => withRecount(current, fresh, ticket.gone));
      })
      .catch(() => {
        // The rows are already gone and the counts read off the rows left; the next load of the scan settles them.
      })
      .finally(() => recounts.current.settle(ticket.seq));
    setSelected((prev) => {
      const next = new Set([...prev].filter((rel) => !gone.has(rel)));
      return next.size === prev.size ? prev : next;
    });
    if (view.photo && gone.has(view.photo)) replaceView({ ...viewFromSearch(currentSearch()), photo: null });
  }

  function toggleSelected(relPath: string) {
    setDeleteConfirm(false);
    setBatchError(null);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(relPath)) next.delete(relPath);
      else next.add(relPath);
      return next;
    });
  }

  function selectAll() {
    setDeleteConfirm(false);
    setBatchError(null);
    const paths = gallery.map((image) => image.rel_path);
    setSelected((prev) => {
      if (paths.every((rel) => prev.has(rel))) {
        const next = new Set(prev);
        for (const rel of paths) next.delete(rel);
        return next;
      }
      const next = new Set(prev);
      for (const rel of paths) next.add(rel);
      return next;
    });
  }

  function selectFlagged() {
    setDeleteConfirm(false);
    setBatchError(null);
    setSelected((prev) => (flagged.every((rel) => prev.has(rel)) ? new Set() : new Set(flagged)));
  }

  function selectShield(pick: ShieldPick) {
    setDeleteConfirm(false);
    setBatchError(null);
    const paths = pathsByShield(gallery, pick, (rel) => labels.get(rel)?.override ?? null);
    setSelected((prev) => (paths.length > 0 && paths.every((rel) => prev.has(rel)) ? new Set() : new Set(paths)));
  }

  async function deleteSelected() {
    if (!summary) return;
    // An older curator deletes only under-18 exposed images; one with `delete_any` takes any selected image in view.
    const paths = (deleteAny ? gallery.map((image) => image.rel_path) : flagged).filter((rel) => selected.has(rel));
    if (paths.length === 0) return;
    if (!deleteConfirm) {
      setDeleteConfirm(true);
      return;
    }
    setBatchDeleting(true);
    setBatchError(null);
    try {
      await deleteImages(summary.scan_id, paths);
      dropDeleted(summary.scan_id, paths);
      setDeleteConfirm(false);
    } catch (err: unknown) {
      setBatchError(err instanceof Error ? err.message : "Could not delete the selected files.");
      setDeleteConfirm(false);
    } finally {
      setBatchDeleting(false);
    }
  }

  function changeGallery(patch: { sort?: GridSort; direction?: SortDirection; ageFrom?: number | null; ageTo?: number | null; faceView?: FaceView; shieldView?: ShieldView; tag?: string | null }) {
    if (patch.sort != null) setSort(patch.sort);
    // File name and head pose read first-to-last; the rest lead with the highest value.
    if (patch.sort != null && patch.direction == null) setSortDirection(ASCENDING_SORTS.includes(patch.sort) ? "asc" : "desc");
    if (patch.direction != null) setSortDirection(patch.direction);
    if ("ageFrom" in patch) setAgeFrom(patch.ageFrom ?? null);
    if ("ageTo" in patch) setAgeTo(patch.ageTo ?? null);
    if (patch.faceView != null) setFaceView(patch.faceView);
    if (patch.shieldView != null) setShieldView(patch.shieldView);
    if ("tag" in patch) setTag(patch.tag ?? null);
    if (view.page !== 1) replaceView({ ...view, page: 1 });
  }
  /** Why each veiled frame is veiled, for the People cards; the grid and detail view work it out per frame. */
  const veils = useMemo(() => {
    const veiled = new Map<string, Veil>();
    for (const image of summary?.results ?? []) {
      const veil = veilFor(image, pending, displayBlur, labels.get(image.rel_path)?.override ?? null);
      if (veil) veiled.set(image.rel_path, veil);
    }
    return veiled;
  }, [summary, pending, displayBlur, labels]);
  const peopleEnabled = gates.faces || (summary?.face_clusters.length ?? 0) > 0;

  function downloadPaths() {
    if (!keepSet) return;
    const rows = keepSet.rows;
    downloadText("paths.txt", keptPathList(rows), "text/plain");
    window.setTimeout(() => {
      downloadText("paths.jsonl", selectionJsonl(rows), "application/x-ndjson");
    }, 150);
  }

  async function onExport(dest: string, mode: ExportMode, writeXmp: boolean) {
    if (!summary) return;
    setExporting(true);
    setExportError(null);
    setExportProgress(null);
    const sidecars = Boolean(health?.export_sidecars);
    const scanId = summary.scan_id;
    try {
      const result = await exportScan(scanId, dest, mode, selectBody(view.filter, gates, summary), setExportProgress, {
        writeXmp,
        faceNames: view.faceNames,
        carrySidecars: sidecars,
        runStats: sidecars ? currentRunStats() : null,
      });
      setExportResult(result);
      // Moved files are gone from the source folder: they leave the grid, the way a delete does.
      // The curator drops them from the cached scan too (export_sidecars), so a reload agrees.
      if (mode === "move") {
        const moved = Object.keys(result.exported_paths);
        if (moved.length > 0) dropDeleted(scanId, moved);
        const body = await getScans().catch(() => null);
        if (body) setScanList(body);
      }
    } catch (err: unknown) {
      setExportError(err instanceof Error ? err.message : "Export failed.");
    } finally {
      setExporting(false);
    }
  }

  // Demo: hold the page until the tape is read, so the sidebar does not grow under the reader as it loads.
  if (STATIC && (!tape || !scanList || !detectors)) {
    return (
      <div className="cull-shell min-h-(--cull-h) p-4">
        <h1 className="font-display text-heading">Argus Cull</h1>
        <p className="text-caption text-text-secondary">Which files would make the training set.</p>
        <p className="my-4 max-w-prose text-small text-text-secondary">{DEMO_INTRO}</p>
        <DemoProvenance tape={tape} error={tapeError} />
        <main id="main" />
      </div>
    );
  }

  return (
    <div className="cull-shell grid min-h-(--cull-h) lg:grid-cols-[19rem_1fr]">
      <aside className="space-y-5 overflow-y-auto border-base-700 p-4 lg:max-h-(--cull-h) lg:border-r">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="font-display text-heading">Argus Cull</h1>
            <p className="text-caption text-text-secondary">Which files would make the training set.</p>
            {STATIC ? (
              // The demo's provenance, replay and scans sit at the foot of the sidebar; this jumps there.
              <a href="#about-demo" className="mt-1.5 inline-flex items-center gap-1.5 text-caption text-text-secondary underline-offset-2 hover:text-text-primary hover:underline">
                <DemoBadge state={tape?.provenance.kind === "sample" ? "sample" : "recorded"} />
                demo set · about
              </a>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <DocLink href={DOCS.home} label="argus-curator docs" className="text-small">
              Docs
            </DocLink>
            <ThemeToggle />
          </div>
        </div>
        {STATIC ? null : (
          <>
        <p className="text-caption" role="status">
          {healthError ? <span className="text-error">{healthError}. Scan stays off until the curator answers.</span> : null}
          {health?.status === "ok" ? (
            <span className="text-success">
              Curator{health.version ? ` ${health.version}` : ""} is up{health.allow_move ? " · move allowed" : " · move refused"}.
            </span>
          ) : null}
          {health && !health.source_root ? <span className="text-warning"> No source root is configured.</span> : null}
        </p>
        <button
          type="button"
          className="w-full rounded-md bg-interactive text-on-accent px-3 py-2 text-small font-medium disabled:opacity-40"
          disabled={!sourceReady}
          title={scanBusy ? "A scan is running. The form opens; Scan waits for it to finish." : "Choose a folder, policy and checks"}
          onClick={openScanForm}
        >
          {scanning ? "Scanning…" : scanList?.active ? "Scan in progress" : "New scan"}
        </button>
        {/* The live app only: the demo is one recorded scan, so it has no list of scans. */}
        <ScansTable
          scans={scanList}
          root={root}
          current={view.scan}
          canPurge={scanControl}
          purging={purging}
          rerunning={rerunning}
          onOpen={(scanId, folder) => replaceView({ ...withoutScan(view, folder), scan: scanId })}
          onRerun={(scanId) => void openRerun(scanId)}
          onPurge={() => void onPurge()}
          canForget={Boolean(health?.scan_delete)}
          forgetting={forgetting}
          onForget={(scanId) => void onForget(scanId)}
        />
          </>
        )}
        <SetAgeOutcome summary={summary} />
        <Filters
          filter={view.filter}
          detectors={detectors}
          summary={summary}
          gates={gates}
          faceNames={view.faceNames}
          onChange={(patch) => replaceView(withFilter(view, patch))}
          unblurNsfw={unblurNsfw}
          onUnblurNsfw={setUnblurNsfw}
          // All, Kept or Left out: what the grid shows by the keep set, in the URL as `show`.
          keepView={keepView}
          keptCount={keepCounts?.kept ?? null}
          leftOutCount={keepCounts?.leftOut ?? null}
          onKeepView={(next) => replaceView({ ...view, show: next, page: 1 })}
          policies={allPolicies}
          policyFlags={policyFlags}
          policiesOff={offPolicies}
          onPoliciesOff={(off) => {
            if (rawSummary) setPolicyOff({ scanId: rawSummary.scan_id, off });
          }}
          live={liveScan ? { phases: liveProgress == null ? [] : Array.isArray(liveProgress) ? liveProgress : [liveProgress], pending } : null}
        />
        {STATIC ? (
          // The demo's preamble, at the foot so the filters lead: where the tape came from and the replay.
          <section id="about-demo" aria-label="About this demo" tabIndex={-1} className="space-y-4 border-t border-base-700 pt-4">
            <p className="text-small text-text-secondary">{DEMO_INTRO}</p>
            <DemoProvenance tape={tape} error={tapeError} onResetLabels={summary ? () => void resetLabels() : null} />
            <div className="space-y-2">
              <button
                type="button"
                className="w-full rounded-md bg-interactive text-on-accent px-3 py-2 text-small font-medium disabled:opacity-40"
                disabled={!tape || !detectors || scanning}
                onClick={() => void replay()}
              >
                {scanning ? "Replaying…" : "Replay recorded scan"}
              </button>
              <p className="text-caption text-text-muted">Streams the recorded results in batches, the way a live scan arrives: frames stay blurred until their scores land.</p>
            </div>
          </section>
        ) : null}
      </aside>
      <main id="main" tabIndex={-1} className="space-y-4 overflow-y-auto p-4 lg:max-h-(--cull-h)">
        <header className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-small text-text-secondary">
            {scanning || (scanList?.active && (!summary || summary.scan_id === scanList.active.scan_id))
              ? summary && summary.results.length > 0
                ? `${summary.results.length} of ${summary.total} images`
                : "Scanning"
              : keepSet
                ? `${keepSet.kept} of ${keepSet.total} kept`
                : summary
                  ? `${summary.total} images`
                  : "No scan yet"}
            {STATIC ? (
              // The replay lives at the foot of the sidebar too; this keeps it in reach beside the grid.
              <button
                type="button"
                className="ml-2 rounded-md border border-base-600 px-2 py-0.5 text-caption text-text-secondary hover:border-accent-primary hover:text-text-primary disabled:opacity-40"
                disabled={!tape || !detectors || scanning}
                onClick={() => void replay()}
              >
                {scanning ? "Replaying…" : "Replay scan"}
              </button>
            ) : null}
          </p>
          {summary && summary.total > 0 ? (
            (() => {
              const made = madeWith(summary, health?.version);
              return (
                <p className="flex flex-wrap items-center gap-x-2 text-caption text-text-muted">
                  <Tooltip text={made.note}>
                    <span tabIndex={0}>{made.line}</span>
                  </Tooltip>
                  <DocLink href={DOCS.home} label="argus-curator docs" />
                </p>
              );
            })()
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Tooltip text="Every image in the scan, as tiles you can filter, sort and select.">
              <button
                type="button"
                className={`rounded-md border px-3 py-1.5 text-small ${view.view === "grid" ? "border-accent-primary" : "border-base-600"}`}
                onClick={() => replaceView({ ...view, view: "grid", page: 1 })}
              >
                Grid
              </button>
            </Tooltip>
            <Tooltip text={peopleEnabled ? "Images grouped by face cluster. Open a cluster to see and name that identity." : "Needs a scan with face detection."}>
              <button
                type="button"
                className={`rounded-md border px-3 py-1.5 text-small disabled:opacity-40 ${view.view === "people" ? "border-accent-primary" : "border-base-600"}`}
                disabled={!peopleEnabled}
                onClick={() => replaceView({ ...view, view: "people", page: 1 })}
              >
                People
              </button>
            </Tooltip>
            <Tooltip text={subset ? "Scores the keep set as a training subset: how many are kept, mean quality, sharpness and size, with warnings such as near-duplicates or frames near the quality floor." : "Available once the keep set is calculated, after the scan."}>
              <button type="button" className="rounded-md border border-base-600 px-3 py-1.5 text-small disabled:opacity-40" disabled={!subset} onClick={() => setSubsetOpen(true)}>
                Evaluate keep set
              </button>
            </Tooltip>
            <Tooltip text={policyNames.length > 0 ? "Each SingGuard policy this scan ran: flag rate, rules fired, agreement with the official policy, and accuracy against your labels." : "Needs a scan that ran SingGuard."}>
              <button type="button" className="rounded-md border border-base-600 px-3 py-1.5 text-small disabled:opacity-40" disabled={policyNames.length === 0} onClick={() => setPolicyOpen(true)}>
                Policies
              </button>
            </Tooltip>
            <Tooltip text={keepSet ? "Two files: paths.txt lists every kept image, one per line; paths.jsonl has every image with the reason it was kept or left out." : "Available once the keep set is calculated, after the scan."}>
              <button type="button" className="rounded-md border border-base-600 px-3 py-1.5 text-small disabled:opacity-40" disabled={!keepSet} onClick={downloadPaths}>
                Download paths
              </button>
            </Tooltip>
            <Tooltip text="A JSON file of this run: pass and fail counts, the ages read, NudeNet bands, each policy's flag rate, and the setting, wardrobe and prop tags that moved it.">
              <button type="button" className="rounded-md border border-base-600 px-3 py-1.5 text-small disabled:opacity-40" disabled={!summary || liveScan} onClick={downloadRunStats}>
                Run stats
              </button>
            </Tooltip>
            <DocLink href={DOCS.runStats} label="The run stats format" className="self-center">
              Run stats format
            </DocLink>
            <Tooltip text={STATIC ? OFF.export : keepSet ? "Copy, symlink, or (when the curator allows it) move the keep set into a folder under the export root, with a manifest." : "Available once the keep set is calculated, after the scan."}>
              <button
                type="button"
                className="rounded-md bg-interactive text-on-accent px-3 py-1.5 text-small font-medium disabled:opacity-40 aria-disabled:cursor-not-allowed aria-disabled:opacity-40"
                // The demo keeps Export focusable, so its tooltip says why on focus as well as hover.
                disabled={!keepSet && !STATIC}
                aria-disabled={STATIC || undefined}
                onClick={() => {
                  if (STATIC) return;
                  setExportResult(null);
                  setExportError(null);
                  setExportProgress(null);
                  setExportOpen(true);
                }}
              >
                Export
              </button>
            </Tooltip>
          </div>
          </div>
          {liveProgress ? (
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <ProgressBar progress={liveProgress} />
              </div>
              {scanControl ? (
                <button
                  type="button"
                  className="shrink-0 rounded-md border border-base-600 px-3 py-1.5 text-small hover:border-warning hover:text-warning disabled:opacity-40"
                  disabled={stopping || Boolean(scanList?.active?.cancelling)}
                  title="Stop the running scan. Checks already in flight finish; the partial scan is dropped."
                  onClick={() => void onStop()}
                >
                  {stopping || scanList?.active?.cancelling ? "Stopping…" : "Stop"}
                </button>
              ) : null}
            </div>
          ) : null}
        </header>
        {error ? <p className="text-small text-error">{error}</p> : null}
        {!summary && !scanning && !scanList?.active ? (
          <p className="text-text-secondary">
            Pick a folder under the source root and scan it. Rejected images stay in the grid and say why they were left out.
          </p>
        ) : null}
        {!summary && (scanning || scanList?.active) ? (
          <p className="text-text-secondary">Images appear here as each batch finishes.</p>
        ) : null}
        {summary && summary.total === 0 ? <p className="text-text-secondary">This folder has no images the curator can read.</p> : null}
        {view.view === "people" && summary ? (
          <People
            clusters={summary.face_clusters}
            scanId={summary.scan_id}
            active={view.cluster}
            names={view.faceNames}
            veils={veils}
            onOpen={(cluster) => replaceView(withFilter({ ...view, view: "people", cluster }, { faceClusters: [cluster] }))}
            onClear={() => replaceView(withFilter({ ...view, cluster: null }, { faceClusters: [] }))}
            onName={(cluster, name) => replaceView(withFaceName(view, cluster, name))}
          />
        ) : null}
        {summary && view.view === "grid" ? (
          <PhotoGrid
            images={gallery}
            reasons={reasons}
            scanId={summary.scan_id}
            page={page}
            pending={pending}
            scanning={liveScan}
            blur={displayBlur}
            sort={sort}
            direction={sortDirection}
            ageFrom={ageFrom}
            ageTo={ageTo}
            unfilteredCount={visible.length}
            onSort={(next) => changeGallery({ sort: next })}
            onDirection={(next) => changeGallery({ direction: next })}
            onAge={(from, to) => changeGallery({ ageFrom: from, ageTo: to })}
            faceView={faceView}
            onFaceView={(next) => changeGallery({ faceView: next })}
            shieldView={shieldView}
            onShieldView={(next) => changeGallery({ shieldView: next })}
            facesRan={facesKnown}
            tag={tag}
            tagOptions={tagOptions}
            onTag={(next) => changeGallery({ tag: next })}
            keepView={keepView}
            onPage={(nextPage) => replaceView({ ...view, page: nextPage })}
            onOpen={openPhoto}
            selected={selected}
            onToggleSelected={toggleSelected}
            onSelectAll={selectAll}
            onSelectFlagged={selectFlagged}
            onSelectShield={selectShield}
            onDeleteSelected={() => void deleteSelected()}
            deleteConfirm={deleteConfirm}
            deleting={batchDeleting}
            deleteError={batchError}
            labels={labels}
            policies={gridPolicies}
            deleteAny={deleteAny}
            deleteOff={STATIC ? OFF.delete : null}
          />
        ) : null}
        {summary && view.view === "people" && view.cluster ? (
          <PhotoGrid
            images={gallery}
            reasons={reasons}
            scanId={summary.scan_id}
            page={page}
            pending={pending}
            scanning={liveScan}
            blur={displayBlur}
            sort={sort}
            direction={sortDirection}
            ageFrom={ageFrom}
            ageTo={ageTo}
            unfilteredCount={visible.length}
            onSort={(next) => changeGallery({ sort: next })}
            onDirection={(next) => changeGallery({ direction: next })}
            onAge={(from, to) => changeGallery({ ageFrom: from, ageTo: to })}
            faceView={faceView}
            onFaceView={(next) => changeGallery({ faceView: next })}
            shieldView={shieldView}
            onShieldView={(next) => changeGallery({ shieldView: next })}
            facesRan={facesKnown}
            tag={tag}
            tagOptions={tagOptions}
            onTag={(next) => changeGallery({ tag: next })}
            keepView={keepView}
            onPage={(nextPage) => replaceView({ ...view, page: nextPage })}
            onOpen={openPhoto}
            selected={selected}
            onToggleSelected={toggleSelected}
            onSelectAll={selectAll}
            onSelectFlagged={selectFlagged}
            onSelectShield={selectShield}
            onDeleteSelected={() => void deleteSelected()}
            deleteConfirm={deleteConfirm}
            deleting={batchDeleting}
            deleteError={batchError}
            labels={labels}
            policies={gridPolicies}
            deleteAny={deleteAny}
            deleteOff={STATIC ? OFF.delete : null}
          />
        ) : null}
        <p className="text-caption text-text-muted">
          Captions and compare live in{" "}
          <ExternalLink className="text-accent-tertiary underline underline-offset-2" href={LIGHTBOX_URL}>
            Lightbox
          </ExternalLink>
          . This demo does not train, geotag, or write names back into the photo folder.
          {STATIC ? (
            <>
              {" "}
              Run it yourself against a curator:{" "}
              <ExternalLink className="text-accent-tertiary underline underline-offset-2" href={REPO_URL}>
                {REPO_URL.replace(/^https:\/\//, "")}
              </ExternalLink>
              .
            </>
          ) : null}
        </p>
      </main>
      {photo && summary ? (
        <PhotoDialog
          image={photo}
          scanId={summary.scan_id}
          reason={reasons?.get(photo.rel_path)}
          pending={pending}
          facesRan={facesKnown}
          scanning={liveScan}
          blur={displayBlur}
          onClose={() => replaceView({ ...view, photo: null })}
          onPrevious={previousPhoto ? () => openPhoto(previousPhoto.rel_path) : null}
          onNext={nextPhoto ? () => openPhoto(nextPhoto.rel_path) : null}
          position={photoIndex >= 0 ? `${photoIndex + 1} of ${gallery.length}` : null}
          label={labels.get(photo.rel_path) ?? null}
          policies={policyNames}
          labelSaving={labelSaving}
          labelError={labelError}
          onLabel={(next) => void saveLabel(photo.rel_path, next)}
          cohorts={cohorts}
          autoTags={auto.get(photo.rel_path) ?? []}
          caption={captions.get(photo.abs_path) ?? null}
          deleteOff={STATIC ? OFF.delete : null}
          onDelete={async () => {
            if (!summary || !photo) return;
            const scanId = summary.scan_id;
            const rel = photo.rel_path;
            await deleteImages(scanId, [rel]);
            dropDeleted(scanId, [rel]);
          }}
        />
      ) : null}
      {scanForm ? (
        <ScanDialog
          initial={scanForm.template}
          from={scanForm.from}
          detectors={detectors}
          health={health}
          root={root}
          policies={guardPolicies}
          canScan={canScan}
          busyLabel={!sourceReady ? "The curator is not ready." : scanBusy ? "A scan is running. Scan is available once it finishes, or stop it from the progress bar." : null}
          onClose={() => setScanForm(null)}
          onScan={(template) => void onScan(template)}
        />
      ) : null}
      {subsetOpen && subset ? <SubsetDialog report={subset} onClose={() => setSubsetOpen(false)} onOpenFrame={openPhoto} /> : null}
      {policyOpen ? (
        <PolicyDialog
          stats={stats}
          total={viewed.length}
          labelled={labelledInView}
          cohorts={cohortsInView}
          cohortTotal={cohortBase.length}
          cohortNotes={[cohortError, wantsCaptions ? captionError : null].filter((note): note is string => Boolean(note))}
          onClose={() => setPolicyOpen(false)}
          onDownloadLabels={labels.size > 0 ? downloadLabels : null}
          catalog={guardPolicies}
        />
      ) : null}
      {exportOpen ? (
        <ExportDialog
          allowMove={Boolean(health?.allow_move)}
          copyOnly={Boolean(summary?.results.some((image) => image.crop))}
          initialDest={summary && root != null ? defaultExportDest(folderLabel(summary.folder, root).rel) : "selection"}
          exportRoot={health?.export_root ?? null}
          sidecars={Boolean(health?.export_sidecars)}
          kept={keepSet?.kept ?? null}
          busy={exporting}
          progress={exportProgress}
          error={exportError}
          result={exportResult}
          onClose={() => setExportOpen(false)}
          onExport={(dest, mode, writeXmp) => void onExport(dest, mode, writeXmp)}
          onDownloadExported={() => {
            if (exportResult) downloadText("exported-abs-paths.txt", exportedAbsPathList(exportResult), "text/plain");
          }}
        />
      ) : null}
    </div>
  );
}
