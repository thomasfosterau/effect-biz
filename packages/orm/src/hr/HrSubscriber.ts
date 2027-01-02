/**
 * The subscriber that keeps employees in step with their parties. A host
 * gives it to its `Dispatcher`.
 *
 * @module
 */

import * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as PartyEvent from "@thomasfosterau/effect-biz/party/PartyEvent";
import { everyPage, fieldsOf } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import { survivorOf } from "../party/internal/reads.js";
import { PartyStores } from "../party/internal/stores.js";
import { HrStores } from "./internal/stores.js";

/**
 * Moves the employees of parties that were merged (`party.merged`) to the
 * party that has replaced them. An archived employee stays as it is.
 *
 * Where both were employed by one company at once, the person then has two
 * employments there: end or archive the one that is not theirs.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as HrSubscriber from "@thomasfosterau/effect-biz-orm/hr/HrSubscriber";
 *
 * // Give it to the host's `Dispatcher` with the others.
 * console.log(Effect.isEffect(HrSubscriber.repointMerged)); // true
 * ```
 */
export const repointMerged: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<Layer.Services<typeof HrStores.layer>>
> = Subscriber.make(
  "hr.repoint-merged-parties",
  [PartyEvent.Merged],
  ({ payload: { partyId, mergedIds } }) =>
    Effect.gen(function* () {
      const { employees } = yield* HrStores;
      const parties = yield* PartyStores.from("parties").pipe(PartyStores.provide);
      const { id: survivorId } = yield* survivorOf(parties, partyId);
      yield* Effect.forEach(
        yield* everyPage((page) => employees.find({ in: { partyId: mergedIds } }, page)),
        (each) =>
          employees.update(new Employee.Employee({ ...fieldsOf(each), partyId: survivorId })),
        { concurrency: 1, discard: true },
      );
    }),
).pipe(HrStores.provide);
