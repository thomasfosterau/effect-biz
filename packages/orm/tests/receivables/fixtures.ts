import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
import * as Invoices from "@thomasfosterau/effect-biz/invoicing/Invoices";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PaymentTerms from "@thomasfosterau/effect-biz/payment-terms/PaymentTerms";
import type * as Ageing from "@thomasfosterau/effect-biz/receivables/Ageing";
import type * as Receivable from "@thomasfosterau/effect-biz/receivables/Receivable";
import * as Receivables from "@thomasfosterau/effect-biz/receivables/Receivables";
import * as Foundation from "../../src/sql/Foundation.ts";
import * as Migrator from "../../src/sql/Migrator.ts";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { show } from "../../../core/tests/catalogue/fixtures.ts";
import { handleAll } from "../sales/fixtures.ts";
import * as InvoicingLink from "../../src/receivables/InvoicingLink.ts";
import * as ReceivableStorage from "../../src/receivables/Receivables.ts";
import type { Database } from "../databases.ts";
import * as Invoicing from "../invoicing/fixtures.ts";

/** Receivables over the real invoicing, in one database. */
export const servicesOn = <E>(database: Layer.Layer<Database, E>) =>
  ReceivableStorage.layer.pipe(
    Layer.provide(Authorization.layerPermissive),
    Layer.provide(
      Layer.effectDiscard(
        Effect.orDie(Migrator.run([Foundation.module, ReceivableStorage.module])),
      ),
    ),
    Layer.provideMerge(Invoicing.servicesOn(database)),
  );

/** Terms that ask for a third at once and the rest after 30 days. */
export const newTerms = PaymentTerms.PaymentTerms.use((terms) =>
  terms.create({
    code: "THIRD",
    name: "A third at once, and the rest after 30 days",
    instalments: [
      { parts: 1, due: { _tag: "Days", days: 0 } },
      { parts: 2, due: { _tag: "Days", days: 30 } },
    ],
  }),
);

/** An invoice that was issued, a third of it due at once and the rest after 30 days. */
export const inThirds = Effect.fnUntraced(function* (
  customerId: Party.PartyId,
  lines: Invoice.CreateInput["lines"],
  date?: Invoice.IssueInput,
) {
  const invoices = yield* Invoices.Invoices;
  const { id } = yield* invoices.create({ customerId, lines: lines ?? [], paymentTerms: "THIRD" });
  return yield* invoices.issue(id, date);
});

/** Has receivables hear of what invoicing has done. */
export const follow = Effect.flatMap(InvoicingLink.followInvoices, handleAll);

/** What there is of a customer, the earliest due first. */
export const receivablesOf = (customerId: Party.PartyId) =>
  Effect.map(
    Receivables.Receivables.use((receivables) =>
      receivables.find({ eq: { customerId }, sort: [{ field: "dueOn" }] }),
    ),
    ({ items }) => items,
  );

/** The receivable of a document, which has one. */
export const receivableOf = (entityId: string) =>
  Receivables.Receivables.use((receivables) => receivables.find({ eq: { entityId } })).pipe(
    Effect.flatMap(({ items }) => Effect.fromOption(Array.head(items))),
  );

/** What is left of a receivable, and where it is in its life. */
export const said = ({
  number,
  kind,
  outstanding,
  outstandingBase,
  status,
}: Receivable.Receivable) =>
  `${number} ${kind} ${show(outstanding)} (${show(outstandingBase)}), ${status}`;

export const allSaid = (customerId: Party.PartyId) =>
  Effect.map(receivablesOf(customerId), Array.map(said));

/** The rows of an ageing: what is not due, each band, the credit and the total. */
export const ageing = (input: Ageing.AgeingInput) =>
  Effect.map(
    Receivables.Receivables.use((receivables) => receivables.ageing(input)),
    ({ rows }) =>
      Array.map(rows, ({ notDue, overdue, credit, total }) => [
        show(notDue),
        ...Array.map(overdue, show),
        show(credit),
        show(total),
      ]),
  );
