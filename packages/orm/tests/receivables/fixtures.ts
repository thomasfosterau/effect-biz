import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as CreditNote from "@thomasfosterau/effect-biz/invoicing/CreditNote";
import * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
import * as Invoices from "@thomasfosterau/effect-biz/invoicing/Invoices";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PaymentTerms from "@thomasfosterau/effect-biz/payment-terms/PaymentTerms";
import type * as Ageing from "@thomasfosterau/effect-biz/receivables/Ageing";
import type * as Receivable from "@thomasfosterau/effect-biz/receivables/Receivable";
import * as Receivables from "@thomasfosterau/effect-biz/receivables/Receivables";
import type * as Money from "@thomasfosterau/effect-biz/Money";
import * as CustomerPayment from "@thomasfosterau/effect-biz/receivables/CustomerPayment";
import * as CustomerPayments from "@thomasfosterau/effect-biz/receivables/CustomerPayments";
import * as LedgerLink from "@thomasfosterau/effect-biz/receivables/LedgerLink";
import * as ExchangeAccounts from "@thomasfosterau/effect-biz/ledger/ExchangeAccounts";
import * as Journal from "@thomasfosterau/effect-biz/ledger/Journal";
import * as Foundation from "../../src/sql/Foundation.ts";
import * as Migrator from "../../src/sql/Migrator.ts";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { show } from "../../../core/tests/catalogue/fixtures.ts";
import { handleAll, inCompanyWith, numbered } from "../sales/fixtures.ts";
import * as InvoicingLink from "../../src/receivables/InvoicingLink.ts";
import * as ReceivableStorage from "../../src/receivables/Receivables.ts";
import * as SalesLink from "../../src/receivables/SalesLink.ts";
import type { Database } from "../databases.ts";
import * as Invoicing from "../invoicing/fixtures.ts";

const receivablesLayer = Layer.merge(ReceivableStorage.layer, SalesLink.layerCreditExposure).pipe(
  Layer.provide(Authorization.layerPermissive),
  Layer.provide(
    Layer.effectDiscard(Effect.orDie(Migrator.run([Foundation.module, ReceivableStorage.module]))),
  ),
);

/** Receivables over the real invoicing, in one database. */
export const servicesOn = <E>(database: Layer.Layer<Database, E>) =>
  receivablesLayer.pipe(Layer.provideMerge(Invoicing.servicesOn(database)));

/** The same, beside sales. */
export const servicesWithSales = <E>(database: Layer.Layer<Database, E>) =>
  receivablesLayer.pipe(Layer.provideMerge(Invoicing.servicesWithSales(database)));

/** The same, posted to a ledger in the same database. */
export const servicesWithLedger = <E>(database: Layer.Layer<Database, E>) =>
  receivablesLayer.pipe(
    Layer.provideMerge(
      Invoicing.servicesWithLedger(
        database,
        Array.appendAll(LedgerLink.needs, ExchangeAccounts.needs),
        [LedgerLink.poster],
      ),
    ),
  );

/** Runs a case as Ana, for a new company that numbers everything here. */
export const inCompany = inCompanyWith([
  ["INV", Invoice.documentType],
  ["CN", CreditNote.documentType],
  ["PAY", CustomerPayment.documentType],
  ["J", Journal.documentType],
  ...numbered,
]);

/** Money that came in by transfer. */
export const received = (
  customerId: Party.PartyId,
  amount: Money.Money,
  input: Partial<CustomerPayment.RecordInput> = {},
) =>
  CustomerPayments.CustomerPayments.use((payments) =>
    payments.record({ customerId, amount, method: "bank-transfer", ...input }),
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

/** Has invoicing hear of what was settled. */
export const tell = Effect.flatMap(InvoicingLink.tellInvoices, handleAll);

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
