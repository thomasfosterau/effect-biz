/**
 * The subscribers that keep invoices in step with the rest of the business. A
 * host gives those it wants to its `Dispatcher`.
 *
 * See {@link repointMerged} for an example.
 *
 * @module
 */

import * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
import * as PartyEvent from "@thomasfosterau/effect-biz/party/PartyEvent";
import * as PartyRepository from "@thomasfosterau/effect-biz/party/PartyRepository";
import * as PartySnapshot from "@thomasfosterau/effect-biz/party/PartySnapshot";
import { everyPage, fieldsOf } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Effect from "effect/Effect";
import { invoiceStore } from "./internal/stores.js";

/**
 * Moves the invoices of customers that were merged (`party.merged`) to the
 * customer that has replaced them. The names and addresses on them stay as
 * they were sent, and an archived invoice stays as it is.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as InvoicingSubscriber from "@thomasfosterau/effect-biz-orm/invoicing/InvoicingSubscriber";
 *
 * // Give it to the host's `Dispatcher` with the others.
 * console.log(Effect.isEffect(InvoicingSubscriber.repointMerged)); // true
 * ```
 */
export const repointMerged: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<Effect.Services<typeof invoiceStore> | PartyRepository.PartyRepository>
> = Subscriber.make(
  "invoicing.repoint-merged-parties",
  [PartyEvent.Merged],
  ({ payload: { partyId, mergedIds } }) =>
    Effect.gen(function* () {
      const invoices = yield* invoiceStore;
      const parties = yield* PartyRepository.PartyRepository;
      const { id: customerId } = yield* PartyRepository.survivorOf(parties, partyId);
      yield* Effect.forEach(
        yield* everyPage((page) => invoices.find({ in: { customerId: mergedIds } }, page)),
        (each) =>
          invoices.update(
            new Invoice.Invoice({
              ...fieldsOf(each),
              customerId,
              billTo: new PartySnapshot.PartySnapshot({
                ...fieldsOf(each.billTo),
                partyId: customerId,
              }),
            }),
          ),
        { concurrency: 1, discard: true },
      );
    }),
);
