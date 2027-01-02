/**
 * An entry of a gift card or a store credit: what went on it or came off it.
 * Entries never change, and a balance is their sum.
 *
 * See {@link signOf} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as EntityRef from "../EntityRef.js";
import * as Id from "../Id.js";
import * as Money from "../Money.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import * as StoredValue from "./StoredValue.js";

/** The kind of entity an entry is: what errors name. */
export const ENTITY = "StoredValueEntry";

/** An entry's id. */
export const StoredValueEntryId = Id.make("StoredValueEntryId");

/** An entry's id. */
export type StoredValueEntryId = typeof StoredValueEntryId.Type;

/**
 * What happened: money was put on it (`issued`), paid for goods (`spent`),
 * was paid out as money (`refunded`), or ran out of time (`expired`).
 */
export const Kind = Schema.Literals(["issued", "spent", "refunded", "expired"]);

/** What happened. */
export type Kind = typeof Kind.Type;

/** What went on a card or credit, or came off it. */
export class StoredValueEntry extends Schema.Class<
  StoredValueEntry,
  { readonly brand: unique symbol }
>("@effect-biz/pos/StoredValueEntry/StoredValueEntry")({
  /** Its id. */
  id: StoredValueEntryId,
  /** The company that owes the money. */
  companyId: Tenancy.CompanyId,
  /** The card or credit. */
  storedValueId: StoredValue.StoredValueId,
  /** What happened. */
  kind: Kind,
  /** How much: above zero, whichever way it went. */
  amount: Money.Money,
  /** The document it was for, such as a sale: the card or credit itself when for none. */
  ...EntityRef.fields,
  /** Who did it, and when. */
  audit: Audit.AuditFields,
}) {}

/** Which entries to find: those that meet every condition given. */
export type StoredValueEntryQuery = Query.Query<StoredValueEntry>;

/**
 * Whether an entry adds to the balance or takes from it.
 *
 * @example
 * ```ts
 * import * as StoredValueEntry from "@thomasfosterau/effect-biz/pos/StoredValueEntry";
 *
 * console.log(StoredValueEntry.signOf("issued"), StoredValueEntry.signOf("expired")); // 1 -1
 * ```
 */
export const signOf = (kind: Kind): 1 | -1 => (kind === "issued" ? 1 : -1);
