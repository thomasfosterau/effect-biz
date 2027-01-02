import * as InvoicingLink from "@thomasfosterau/effect-biz-orm/receivables/InvoicingLink";
import * as ReceivableStorage from "@thomasfosterau/effect-biz-orm/receivables/Receivables";
import * as ReceivablesSubscriber from "@thomasfosterau/effect-biz-orm/receivables/ReceivablesSubscriber";
import * as AccountMappings from "@thomasfosterau/effect-biz/ledger/AccountMappings";
import * as Journals from "@thomasfosterau/effect-biz/ledger/Journals";
import * as AllocationEvent from "@thomasfosterau/effect-biz/receivables/AllocationEvent";
import * as Allocations from "@thomasfosterau/effect-biz/receivables/Allocations";
import * as CustomerPayment from "@thomasfosterau/effect-biz/receivables/CustomerPayment";
import * as CustomerPaymentEvent from "@thomasfosterau/effect-biz/receivables/CustomerPaymentEvent";
import * as CustomerPayments from "@thomasfosterau/effect-biz/receivables/CustomerPayments";
import * as ReceiptLedgerLink from "@thomasfosterau/effect-biz/receivables/LedgerLink";
import * as ReceivableEvent from "@thomasfosterau/effect-biz/receivables/ReceivableEvent";
import * as Receivables from "@thomasfosterau/effect-biz/receivables/Receivables";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Module from "./Module.ts";

export const receivables = Module.make({
  catalogues: [Receivables.actions, Allocations.actions, CustomerPayments.actions],
  staff: [
    ...Module.every([Receivables.actions, Allocations.actions]),
    // They write down what customers paid. Paying it back, and taking either back, is for admins.
    ...Array.map(["record", "read", "list"] as const, (verb) =>
      CustomerPayments.actions.action(verb),
    ),
  ],
  systems: [
    ReceivableStorage.lookUp,
    InvoicingLink.lookUp,
    // What posts what customers paid.
    {
      name: ReceiptLedgerLink.NAME,
      actions: [AccountMappings.actions.action("read"), Journals.actions.action("record")],
    },
  ],
  trail: Array.flatten([
    ReceivableEvent.auditTrail,
    AllocationEvent.auditTrail,
    CustomerPaymentEvent.auditTrail,
  ]),
  subscribers: Effect.all(
    [
      ReceivablesSubscriber.repointMerged,
      InvoicingLink.followInvoices,
      InvoicingLink.tellInvoices,
      ReceiptLedgerLink.postPayments,
    ],
    { concurrency: 1 },
  ),
  numbered: [[CustomerPayment.documentType, "PAY-{#}"]],
  mapped: [[ReceiptLedgerLink.purposes.bank, "1000"]],
});
