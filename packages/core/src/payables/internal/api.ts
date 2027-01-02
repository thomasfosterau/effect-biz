/**
 * What the HTTP and RPC surfaces share: the request of the list, and each
 * call of the service as the caller.
 *
 * @internal
 */

import type * as Effect from "effect/Effect";
import * as Struct from "effect/Struct";
import * as Api from "../../Api.js";
import * as Authorization from "../../Authorization.js";
import type * as BizError from "../../BizError.js";
import * as Payable from "../Payable.js";
import * as Payables from "../Payables.js";

const { fields } = Payable.Payable;

/** What a list of payables may be filtered and sorted by. */
export const ListPayables = Api.listRequest({
  filter: Struct.pick(fields, [
    "companyId",
    "payeeId",
    "kind",
    "entityKind",
    "entityId",
    "currency",
    "status",
  ]),
  range: Struct.pick(fields, ["date", "dueOn"]),
  sort: ["date", "dueOn"],
});

/** Runs a call of `Payables` as the caller. */
export const withPayables = <A, E extends BizError.BizError, R>(
  call: (payables: Payables.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Payables.Payables.use(call));

/** Runs a list of payables. */
export const findPayables = ({ query, page }: typeof ListPayables.Type) =>
  withPayables((payables) => payables.find(query, page));
