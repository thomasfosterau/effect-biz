/** What only this module's services share. */

import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as BizError from "../../BizError.js";
import type * as Party from "../../party/Party.js";
import type { Document } from "./fields.js";

/** The parties a document is about: the customer, the contact, who pays and who receives it. */
export const partiesOf = ({
  customerId,
  contactId,
  billTo,
  shipTo,
}: Pick<
  Document,
  "customerId" | "contactId" | "billTo" | "shipTo"
>): ReadonlyArray<Party.PartyId> =>
  Array.dedupe([customerId, ...Option.toArray(contactId), billTo.partyId, shipTo.partyId]);

/** A rule of the module that a command would break. */
export const violation = (
  code: string,
  reason: string,
  details?: Readonly<Record<string, string>>,
): BizError.BusinessRuleViolation =>
  new BizError.BusinessRuleViolation({
    code: `sales.${code}`,
    reason,
    details: Option.fromUndefinedOr(details),
  });
