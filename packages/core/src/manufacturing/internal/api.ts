/**
 * What the HTTP and RPC surfaces share: the request of the list, and each call
 * of the service as the caller.
 *
 * @internal
 */

import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Api from "../../Api.js";
import * as Authorization from "../../Authorization.js";
import type * as BizError from "../../BizError.js";
import * as BillOfMaterials from "../BillOfMaterials.js";
import * as BillsOfMaterials from "../BillsOfMaterials.js";

const { fields } = BillOfMaterials.BillOfMaterials;

/** What a list of bills may be filtered and sorted by. */
export const ListBills = Api.listRequest({
  filter: {
    companyId: fields.companyId,
    variantId: fields.variantId,
    productId: fields.productId,
    status: fields.status,
  },
  range: {},
  sort: ["revision"],
});

/** A list of bills, with every condition a caller can write down. */
export const SearchBills = Schema.Struct({
  ...ListBills.fields,
  componentVariantIds: Schema.optionalKey(Schema.Array(fields.variantId)),
});

/** A list of bills, as asked for. */
export type SearchBills = typeof SearchBills.Type;

/** Runs a call of the service as the caller. */
export const withBills = <A, E extends BizError.BizError, R>(
  call: (bills: BillsOfMaterials.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(BillsOfMaterials.BillsOfMaterials.use(call));

/** Runs a list of bills. */
export const findBills = ({ query, page, componentVariantIds }: SearchBills) =>
  withBills((bills) =>
    bills.find(
      { ...query, ...(componentVariantIds !== undefined && { componentVariantIds }) },
      page,
    ),
  );
