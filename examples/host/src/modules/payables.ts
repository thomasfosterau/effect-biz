import * as BillsLink from "@thomasfosterau/effect-biz-orm/payables/BillsLink";
import * as PayableStorage from "@thomasfosterau/effect-biz-orm/payables/Payables";
import * as PayablesSubscriber from "@thomasfosterau/effect-biz-orm/payables/PayablesSubscriber";
import * as PayablesPurchasingLink from "@thomasfosterau/effect-biz-orm/payables/PurchasingLink";
import * as BillLedgerLink from "@thomasfosterau/effect-biz/bills/LedgerLink";
import * as AccountMappings from "@thomasfosterau/effect-biz/ledger/AccountMappings";
import * as Journals from "@thomasfosterau/effect-biz/ledger/Journals";
import * as PaymentLedgerLink from "@thomasfosterau/effect-biz/payables/LedgerLink";
import * as PayableEvent from "@thomasfosterau/effect-biz/payables/PayableEvent";
import * as Payables from "@thomasfosterau/effect-biz/payables/Payables";
import * as PayeeAccountEvent from "@thomasfosterau/effect-biz/payables/PayeeAccountEvent";
import * as PayeeAccounts from "@thomasfosterau/effect-biz/payables/PayeeAccounts";
import * as PaymentBatch from "@thomasfosterau/effect-biz/payables/PaymentBatch";
import * as PaymentBatchEvent from "@thomasfosterau/effect-biz/payables/PaymentBatchEvent";
import * as PaymentBatches from "@thomasfosterau/effect-biz/payables/PaymentBatches";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Module from "./Module.ts";

export const payables = Module.make({
  catalogues: [Payables.actions, PayeeAccounts.actions, PaymentBatches.actions],
  staff: [
    ...Payables.actions.ids,
    // They enter the accounts that payees are paid into, which an admin checks.
    ...Array.map(["add", "read", "list", "retire"] as const, (verb) =>
      PayeeAccounts.actions.action(verb),
    ),
    // They choose what to pay as well. An admin takes the file to the bank, and says what came of it.
    ...Array.map(["create", "read", "list", "update", "submit", "cancel"] as const, (verb) =>
      PaymentBatches.actions.action(verb),
    ),
  ],
  systems: [
    PayableStorage.lookUp,
    BillsLink.lookUp,
    PayablesPurchasingLink.lookUp,
    // What posts payments, which reads what they pay.
    {
      name: PaymentLedgerLink.NAME,
      actions: [
        PaymentBatches.actions.action("read"),
        Payables.actions.action("read"),
        AccountMappings.actions.action("read"),
        Journals.actions.action("record"),
      ],
    },
  ],
  trail: Array.flatten([
    PayableEvent.auditTrail,
    PayeeAccountEvent.auditTrail,
    PaymentBatchEvent.auditTrail,
  ]),
  subscribers: Effect.all(
    [
      PayablesSubscriber.repointMerged,
      PayablesSubscriber.applyDecisions,
      BillsLink.followBills,
      PayablesPurchasingLink.recordPayments,
      // What the payables of each kind of document were posted to.
      PaymentLedgerLink.postPayments({ Bill: BillLedgerLink.purposes.payable }),
    ],
    { concurrency: 1 },
  ),
  numbered: [[PaymentBatch.documentType, "PAY-{#}"]],
  approved: [PaymentBatch.ENTITY],
  mapped: [[PaymentLedgerLink.purposes.bank, "1000"]],
});
