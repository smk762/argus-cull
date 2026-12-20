/**
 * Glue between the generated wire types (`./generated/curator`) and the types the app uses, plus
 * compile-time checks that the two can't part ways unnoticed.
 *
 * Nothing here exists at runtime. `tsc` is the test: after `make sync-curator` moves the curator pin,
 * typecheck fails on any line below that the new schema breaks.
 */

import type * as Wire from "./generated/curator";
import type { ExportBody } from "./paths";
import type { ScanBody } from "./select";
import type {
  AGE_BRACKETS,
  CheckConfig,
  CONTENT_RATINGS,
  ENVIRONMENTS,
  EraxResult,
  ExportResult,
  FaceAttributes,
  FaceConfig,
  FaceDetection,
  GARMENTS,
  GENDERS,
  GuardConfig,
  GuardResult,
  ImageResult,
  NsfwResult,
  NUDENET_LABELS,
  PersonDetection,
  POSES,
  ScanSummary,
  SelectRequest,
  SelectResult,
  TargetProfile,
} from "./types";

/**
 * `T` with the fields `K` always present. The schema marks a config's fields with defaults as
 * optional, because a request may leave them out, but the curator sends them all.
 */
export type Filled<T, K extends keyof T> = Omit<T, K> & Required<Pick<T, K>>;

/**
 * `T` with only the fields `K` required. The schema marks every response field required, because a
 * current curator sends them all; cull also reads older curators and recorded tapes, which leave
 * the newer ones out, so a field it does not count on stays optional.
 */
export type Sparse<T, K extends keyof T = never> = Partial<Omit<T, K>> & Pick<T, K>;

/** `T` with the fields of `O` in place of its own. `O` may name only fields `T` has, so a rename in curator fails here. */
export type Override<T, O extends { [K in keyof O]: K extends keyof T ? unknown : never }> = Omit<T, keyof O> & O;

/** A model as a current curator sends it: every field present, all the way down. */
type Sent<T> = T extends object ? { [K in keyof T]-?: Sent<T[K]> } : T;

type Expect<T extends true> = T;
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
/** The app's type takes everything the curator sends. */
type Takes<Model, App> = [Sent<Model>] extends [App] ? true : false;
/** The curator takes every request the app's type allows. */
type Sends<App, Model> = [App] extends [Model] ? true : false;

/** An image scan, the only kind cull loads: the curator's speech scans have another target profile. */
type ImageScan = Omit<Wire.ScanSummary, "target_profile"> & { target_profile: Wire.TargetProfile };

/**
 * The lists the curator refuses empty (it answers 422). `selectBody` leaves the field out or null
 * instead, which a plain array type can't say, so they are compared as non-empty.
 */
type NonEmpty<T> = T extends readonly (infer Item)[] ? [Item, ...Item[]] : T;
type NonEmptyLists = "content_ratings" | "nsfw_exposed_labels";
type SentSelect = Omit<SelectRequest, NonEmptyLists | "guard_policies"> & { [K in NonEmptyLists]?: NonEmpty<SelectRequest[K]> };

/** Policy names are strings here, so the guard block is compared by field name alone. */
type SentScan = Omit<ScanBody, "guard">;
/** The export's own fields, beside the filters. `run_stats` is whatever JSON the page built. */
type SentExport = SentSelect & Omit<ExportBody, keyof SelectRequest | "run_stats">;

export type WireChecks = [
  // Constants the page lists at runtime.
  Expect<Same<(typeof POSES)[number], NonNullable<Wire.FaceDetection["pose"]>>>,
  Expect<Same<(typeof GENDERS)[number], NonNullable<Wire.FaceAttributes["gender"]>>>,
  Expect<Same<(typeof AGE_BRACKETS)[number], NonNullable<Wire.FaceAttributes["age"]>>>,
  Expect<Same<(typeof ENVIRONMENTS)[number], Wire.SceneTags["environment"]>>,
  Expect<Same<(typeof GARMENTS)[number], Wire.GarmentDetection["label"]>>,
  Expect<Same<(typeof NUDENET_LABELS)[number], Wire.NsfwDetection["label"]>>,
  Expect<Same<(typeof CONTENT_RATINGS)[number], NonNullable<Wire.ImageResult["content_rating"]>>>,

  // What the curator sends.
  Expect<Takes<Wire.NsfwConfig, CheckConfig>>,
  Expect<Takes<Wire.PoseConfig, CheckConfig>>,
  Expect<Takes<Wire.EraxConfig, CheckConfig>>,
  Expect<Takes<Wire.GuardConfig, GuardConfig>>,
  Expect<Takes<Wire.FaceConfig, FaceConfig>>,
  Expect<Takes<Wire.TargetProfile, TargetProfile>>,
  Expect<Takes<Wire.FaceAttributes, FaceAttributes>>,
  Expect<Takes<Wire.FaceDetection, FaceDetection>>,
  Expect<Takes<Wire.PersonDetection, PersonDetection>>,
  Expect<Takes<Wire.NsfwResult, NsfwResult>>,
  Expect<Takes<Wire.EraxResult, EraxResult>>,
  Expect<Takes<Wire.GuardResult, GuardResult>>,
  Expect<Takes<Wire.ImageResult, ImageResult>>,
  Expect<Takes<ImageScan, ScanSummary>>,
  Expect<Takes<Wire.SelectResult, SelectResult>>,
  Expect<Takes<Wire.ExportResult, ExportResult>>,

  // What cull sends. Policy names are checked by the curator: the page offers the ones it lists.
  Expect<Sends<SentSelect, Wire.SelectRequest>>,
  // By value as well, so a field the curator newly requires, or one whose type changed, fails here.
  Expect<Sends<SentScan, Omit<Wire.ScanRequest, "guard">>>,
  Expect<Sends<SentExport, Omit<Wire.ExportRequest, "run_stats">>>,
  // Every field by name too: the request models' fields are all optional, so a renamed one would still fit.
  Expect<Sends<keyof SelectRequest, keyof Wire.SelectRequest>>,
  Expect<Sends<keyof ScanBody, keyof Wire.ScanRequest>>,
  Expect<Sends<keyof ExportBody, keyof Wire.ExportRequest>>,
];
