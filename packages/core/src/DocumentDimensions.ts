/**
 * The port that settles the dimensions of a document's lines as it is
 * committed to: when an order is confirmed, or an invoice issued.
 *
 * Nothing has to fill it. `effect-biz-orm/dimensions/DocumentLink` does, by
 * the rules of each company.
 *
 * See {@link DocumentDimensions} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as BizError from "./BizError.js";
import type * as CalendarDate from "./CalendarDate.js";
import type * as DimensionSet from "./DimensionSet.js";
import type * as EntityRef from "./EntityRef.js";
import type * as NumberSequence from "./NumberSequence.js";
import type * as Tenancy from "./Tenancy.js";

/** The records that a line or its document is about, by what each is to it, the closest first. */
export interface Sources {
  /** What is sold or bought: a `Variant`, then its `Product`. */
  readonly product?: ReadonlyArray<EntityRef.EntityRef>;
  /** The customer or the supplier. */
  readonly party?: ReadonlyArray<EntityRef.EntityRef>;
  /** Who it is for, or who sold it. */
  readonly employee?: ReadonlyArray<EntityRef.EntityRef>;
  /** Where it ships from or arrives. */
  readonly warehouse?: ReadonlyArray<EntityRef.EntityRef>;
}

/** A line whose dimensions are to be settled. */
export interface Line {
  /** What tells it from the others. */
  readonly id: string;
  /** What it says itself. */
  readonly dimensions: DimensionSet.DimensionSet;
  /** The records that it is about. */
  readonly sources?: Sources;
  /**
   * Whether it was settled before, and nobody has changed it since. It is
   * there for the other lines to agree with, and is neither changed nor
   * refused.
   */
  readonly isSettled?: boolean;
}

/** A document whose lines are to have dimensions. */
export interface Request {
  /** The company whose rules they are. */
  readonly companyId: Tenancy.CompanyId;
  /** What type of document it is. */
  readonly documentType: NumberSequence.DocumentType;
  /** The document's day. */
  readonly on: CalendarDate.CalendarDate;
  /** The records that the whole document is about. */
  readonly sources?: Sources;
  /** All of its lines. */
  readonly lines: ReadonlyArray<Line>;
}

/** What settles the dimensions of a document's lines. */
export interface Service {
  /**
   * The dimensions that each line is to keep, in the order of the lines. It
   * refuses a document with something wrong in the dimensions of its lines.
   */
  readonly settle: (
    request: Request,
  ) => Effect.Effect<
    ReadonlyArray<DimensionSet.DimensionSet>,
    BizError.BusinessRuleViolation | BizError.Unavailable,
    Tenancy.TenantContext
  >;
}

/**
 * What settles the dimensions of a document's lines. Unless the host provides
 * another, each line keeps what it says, and nothing is refused.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as DocumentDimensions from "@thomasfosterau/effect-biz/DocumentDimensions";
 *
 * // Beneath the modules whose documents it is for, like any other layer.
 * const isProvided = Effect.map(
 *   DocumentDimensions.DocumentDimensions,
 *   ({ settle }) => typeof settle === "function",
 * );
 * console.log(Effect.runSync(isProvided)); // true
 * ```
 */
export const DocumentDimensions: Context.Reference<Service> = Context.Reference<Service>(
  "@effect-biz/DocumentDimensions/DocumentDimensions",
  {
    defaultValue: () => ({
      settle: ({ lines }) => Effect.succeed(Array.map(lines, ({ dimensions }) => dimensions)),
    }),
  },
);
