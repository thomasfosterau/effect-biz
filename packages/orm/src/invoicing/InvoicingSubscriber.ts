/**
 * The subscribers that keep invoices in step with the rest of the business. A
 * host gives those it wants to its `Dispatcher`.
 *
 * See {@link repointMerged} for an example.
 *
 * @module
 */

import type * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import { partiesAs } from "../party/internal/reading.js";
import { invoicingLookUp } from "./internal/lookUp.js";
import * as CreditNote from "@thomasfosterau/effect-biz/invoicing/CreditNote";
import * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
import * as PartyEvent from "@thomasfosterau/effect-biz/party/PartyEvent";
import * as PartySnapshot from "@thomasfosterau/effect-biz/party/PartySnapshot";
import { everyPage, fieldsOf } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Effect from "effect/Effect";
import { creditNoteStore, invoiceStore } from "./internal/stores.js";

/** The customer on a document, by their new id. */
const renamed = (
  { billTo }: Pick<Invoice.Invoice, "billTo">,
  customerId: Invoice.Invoice["customerId"],
) => ({
  customerId,
  billTo: new PartySnapshot.PartySnapshot({ ...fieldsOf(billTo), partyId: customerId }),
});

/**
 * Moves the invoices and credit notes of customers that were merged
 * (`party.merged`) to the customer that has replaced them. The names and
 * addresses on them stay as they were sent, and an archived one stays as it is.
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
  | Subscriber.Requirements<Effect.Services<typeof invoiceStore | typeof creditNoteStore>>
  | Parties.Parties
> = Subscriber.make(
  "invoicing.repoint-merged-parties",
  [PartyEvent.Merged],
  ({ payload: { partyId, mergedIds } }) =>
    Effect.gen(function* () {
      const invoices = yield* invoiceStore;
      const creditNotes = yield* creditNoteStore;
      const parties = yield* partiesAs(invoicingLookUp);
      const { id: customerId } = yield* parties.get(partyId);
      yield* Effect.forEach(
        yield* everyPage((page) => invoices.find({ in: { customerId: mergedIds } }, page)),
        (each) =>
          invoices.update(new Invoice.Invoice({ ...fieldsOf(each), ...renamed(each, customerId) })),
        { concurrency: 1, discard: true },
      );
      yield* Effect.forEach(
        yield* everyPage((page) => creditNotes.find({ in: { customerId: mergedIds } }, page)),
        (each) =>
          creditNotes.update(
            new CreditNote.CreditNote({ ...fieldsOf(each), ...renamed(each, customerId) }),
          ),
        { concurrency: 1, discard: true },
      );
    }),
);
