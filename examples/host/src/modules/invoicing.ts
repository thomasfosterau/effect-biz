import * as InvoiceStorage from "@thomasfosterau/effect-biz-orm/invoicing/Invoicing";
import * as InvoicingSubscriber from "@thomasfosterau/effect-biz-orm/invoicing/InvoicingSubscriber";
import * as CreditNote from "@thomasfosterau/effect-biz/invoicing/CreditNote";
import * as CreditNoteEvent from "@thomasfosterau/effect-biz/invoicing/CreditNoteEvent";
import * as CreditNotes from "@thomasfosterau/effect-biz/invoicing/CreditNotes";
import * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
import * as InvoiceEvent from "@thomasfosterau/effect-biz/invoicing/InvoiceEvent";
import * as Invoices from "@thomasfosterau/effect-biz/invoicing/Invoices";
import * as InvoiceLedgerLink from "@thomasfosterau/effect-biz/invoicing/LedgerLink";
import * as InvoiceSalesLink from "@thomasfosterau/effect-biz/invoicing/SalesLink";
import * as AccountMappings from "@thomasfosterau/effect-biz/ledger/AccountMappings";
import * as Accounts from "@thomasfosterau/effect-biz/ledger/Accounts";
import * as Journals from "@thomasfosterau/effect-biz/ledger/Journals";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Invoicing from "@thomasfosterau/effect-biz/sales/Invoicing";
import * as SalesOrders from "@thomasfosterau/effect-biz/sales/SalesOrders";
import * as SalesReturns from "@thomasfosterau/effect-biz/sales/SalesReturns";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as Module from "./Module.ts";

const catalogues = [Invoices.actions, CreditNotes.actions];

/** What only the system does: answering what sales asks to have invoiced, and saying what is paid. */
const systemOnly = HashSet.make<ReadonlyArray<string>>(
  Invoices.actions.action("raise"),
  Invoices.actions.action("record-paid"),
  CreditNotes.actions.action("raise"),
);

export const invoicing = Module.make({
  catalogues,
  staff: Array.filter(Module.every(catalogues), (id) => !HashSet.has(systemOnly, id)),
  systems: [
    InvoiceStorage.lookUp,
    // What posts invoices, and asks the ledger before one is issued.
    {
      name: InvoiceLedgerLink.NAME,
      actions: [
        Invoices.actions.action("read"),
        CreditNotes.actions.action("read"),
        AccountMappings.actions.action("read"),
        Accounts.actions.action("read"),
        Journals.actions.action("list"),
        Journals.actions.action("record"),
      ],
    },
    // The ones that draft what sales asks to have invoiced and credited, and tell the order what came of it.
    {
      name: InvoiceSalesLink.NAME,
      actions: [
        SalesOrders.actions.action("read"),
        Invoicing.actions.action("record"),
        Invoicing.actions.action("request"),
        Parties.actions.action("read"),
        ...Array.map(["create", "raise", "read", "list", "archive"] as const, (verb) =>
          Invoices.actions.action(verb),
        ),
        ...Array.map(["read", "list"] as const, (verb) => SalesReturns.actions.action(verb)),
        ...Array.map(["create", "raise", "read", "list"] as const, (verb) =>
          CreditNotes.actions.action(verb),
        ),
      ],
    },
  ],
  trail: Array.flatten([InvoiceEvent.auditTrail, CreditNoteEvent.auditTrail]),
  subscribers: Effect.all(
    [
      InvoicingSubscriber.repointMerged,
      // Each request becomes a draft, which staff issue: `issueInvoices` and
      // `issueCreditNotes` would do that for them.
      InvoiceSalesLink.raiseInvoices,
      InvoiceSalesLink.reportInvoices,
      InvoiceSalesLink.creditReturns,
      InvoiceLedgerLink.postInvoices,
    ],
    { concurrency: 1 },
  ),
  numbered: [
    [Invoice.documentType, "INV-{#}"],
    [CreditNote.documentType, "CN-{#}"],
  ],
  accounts: [
    { code: "1100", name: "Accounts receivable", kind: "asset", isControl: true },
    { code: "4000", name: "Sales", kind: "income" },
  ],
  mapped: [
    [InvoiceLedgerLink.purposes.receivable, "1100"],
    [InvoiceLedgerLink.purposes.revenue, "4000"],
  ],
});
