/**
 * The events a tax code's commands record, each at version 1. A payload
 * carries ids and the code, never a name.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Tenancy from "../Tenancy.js";
import * as Schema from "effect/Schema";
import * as TaxCode from "./TaxCode.js";

/** What every event of a tax code carries. */
export const Payload = Schema.Struct({
  /** The tax code. */
  taxCodeId: TaxCode.TaxCodeId,
  /** The company whose it is. */
  companyId: Tenancy.CompanyId,
  /** What it is named by. */
  code: TaxCode.Code,
});

/** What every event of a tax code carries. */
export type Payload = typeof Payload.Type;

/** The payload of a tax code's events. */
export const payloadOf = ({
  id,
  companyId,
  code,
}: Pick<TaxCode.TaxCode, "id" | "companyId" | "code">): Payload => ({
  taxCodeId: id,
  companyId,
  code,
});

/**
 * A tax code was created.
 *
 * @example
 * ```ts
 * import * as TaxCodeEvent from "@thomasfosterau/effect-biz/tax/TaxCodeEvent";
 *
 * console.log(TaxCodeEvent.Created.type, TaxCodeEvent.Created.version); // "tax.tax-code.created" 1
 * ```
 */
export const Created = DomainEvent.make("tax.tax-code.created", Payload);

/** A tax code was updated. */
export const Updated = DomainEvent.make("tax.tax-code.updated", Payload);

/** A tax code was archived. */
export const Archived = DomainEvent.make("tax.tax-code.archived", Payload);

/** A tax code was restored. */
export const Restored = DomainEvent.make("tax.tax-code.restored", Payload);

/** The events of tax codes, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Archived,
  Restored,
]);
