/** The repositories of invoices and credit notes: they check no policy or rule and record no event. */

import * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as CreditNote from "@thomasfosterau/effect-biz/invoicing/CreditNote";
import * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import * as StorageInternal from "@thomasfosterau/effect-biz/sql/StorageInternal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Repository from "../../Repository.js";
import { tables } from "./tables.js";

type Held = Pick<Invoice.InvoiceQuery, "numbers" | "sourceIds">;

/** The conditions of a query that are not on a field of their own. */
const conditions = Effect.map(
  StorageInternal.conditions,
  ({ amongTexts, insideAny }) =>
    ({ numbers, sourceIds }: Held) => [
      ...StorageInternal.when(Option.fromUndefinedOr(numbers), (each) =>
        amongTexts("document_number", each),
      ),
      ...StorageInternal.when(Option.fromUndefinedOr(sourceIds), (ids) =>
        insideAny("lines", [["source", "document", "entityId"]], ids),
      ),
    ],
);

const makeInvoices = Effect.fnUntraced(function* () {
  const held = yield* conditions;
  const invoices = yield* Repository.make({
    table: (yield* tables).invoices,
    entity: Entity.make(Invoice.ENTITY, Invoice.Invoice),
    filterable: {
      companyId: "id",
      customerId: "id",
      status: "text",
      currency: "text",
      date: "text",
      dueOn: "text",
    },
  });

  return {
    ...invoices,
    find: (query: Invoice.InvoiceQuery, request: Page.Request = {}) =>
      invoices.findWhere(query, request, held(query)),
  };
});

/** The stored invoices. */
export const invoiceStore = makeInvoices();

const makeCreditNotes = Effect.fnUntraced(function* () {
  const held = yield* conditions;
  const creditNotes = yield* Repository.make({
    table: (yield* tables).creditNotes,
    entity: Entity.make(CreditNote.ENTITY, CreditNote.CreditNote),
    filterable: {
      companyId: "id",
      invoiceId: "id",
      customerId: "id",
      status: "text",
      currency: "text",
      date: "text",
    },
  });

  return {
    ...creditNotes,
    find: (query: CreditNote.CreditNoteQuery, request: Page.Request = {}) =>
      creditNotes.findWhere(query, request, held(query)),
  };
});

/** The stored credit notes. */
export const creditNoteStore = makeCreditNotes();
