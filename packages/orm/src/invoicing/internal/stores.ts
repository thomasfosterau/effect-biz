/** The repository of invoices: it checks no policy or rule and records no event. */

import * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import * as StorageInternal from "@thomasfosterau/effect-biz/sql/StorageInternal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Repository from "../../Repository.js";
import { tables } from "./tables.js";

const make = Effect.fnUntraced(function* () {
  const { amongTexts, insideAny } = yield* StorageInternal.conditions;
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
      invoices.findWhere(query, request, [
        ...StorageInternal.when(Option.fromUndefinedOr(query.numbers), (numbers) =>
          amongTexts("document_number", numbers),
        ),
        ...StorageInternal.when(Option.fromUndefinedOr(query.sourceIds), (ids) =>
          insideAny("lines", [["source", "document", "entityId"]], ids),
        ),
      ]),
  };
});

/** The stored invoices. */
export const invoiceStore = make();
