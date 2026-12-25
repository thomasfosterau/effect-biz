/**
 * What the HTTP and RPC surfaces share: the request of the list, and each
 * call of the service as the caller.
 *
 * @internal
 */

import type * as Effect from "effect/Effect";
import * as Api from "../../Api.js";
import * as Authorization from "../../Authorization.js";
import type * as BizError from "../../BizError.js";
import * as RateEntries from "../RateEntries.js";
import * as RateEntry from "../RateEntry.js";

const { from, to, on, source } = RateEntry.RateEntry.fields;

/** What a list of rate entries may be filtered and sorted by. */
export const ListRateEntries = Api.listRequest({
  filter: { from, to, on, source },
  range: { on },
  sort: ["on", "sequence"],
});

/** Runs a call of `RateEntries` as the caller. */
export const withRateEntries = <A, E extends BizError.BizError, R>(
  call: (entries: RateEntries.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(RateEntries.RateEntries.use(call));

/** Runs a list of rate entries. */
export const findRateEntries = ({ query, page }: typeof ListRateEntries.Type) =>
  withRateEntries((entries) => entries.find(query, page));
