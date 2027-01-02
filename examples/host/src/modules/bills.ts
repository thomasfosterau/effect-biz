import * as BillStorage from "@thomasfosterau/effect-biz-orm/bills/Bills";
import * as BillsSubscriber from "@thomasfosterau/effect-biz-orm/bills/BillsSubscriber";
import * as BillsInventoryLink from "@thomasfosterau/effect-biz-orm/bills/InventoryLink";
import * as Bill from "@thomasfosterau/effect-biz/bills/Bill";
import * as BillEvent from "@thomasfosterau/effect-biz/bills/BillEvent";
import * as BillSettings from "@thomasfosterau/effect-biz/bills/BillSettings";
import * as Bills from "@thomasfosterau/effect-biz/bills/Bills";
import * as ClearingEvent from "@thomasfosterau/effect-biz/bills/ClearingEvent";
import * as BillLedgerLink from "@thomasfosterau/effect-biz/bills/LedgerLink";
import * as BillSettingsEvent from "@thomasfosterau/effect-biz/bills/SettingsEvent";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as AccountMappings from "@thomasfosterau/effect-biz/ledger/AccountMappings";
import * as Journals from "@thomasfosterau/effect-biz/ledger/Journals";
import * as Receiving from "@thomasfosterau/effect-biz/purchasing/Receiving";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Module from "./Module.ts";

export const bills = Module.make({
  catalogues: [Bills.actions, BillSettings.actions],
  staff: Bills.actions.ids,
  systems: [
    BillStorage.lookUp,
    BillsInventoryLink.lookUp,
    // What posts bills, which reads what they are for.
    {
      name: BillLedgerLink.NAME,
      actions: [
        Bills.actions.action("read"),
        Receiving.actions.action("match"),
        Products.actions.action("list"),
        AccountMappings.actions.action("read"),
        Journals.actions.action("record"),
      ],
    },
  ],
  trail: Array.flatten([
    BillEvent.auditTrail,
    ClearingEvent.auditTrail,
    BillSettingsEvent.auditTrail,
  ]),
  subscribers: Effect.all(
    [
      BillsSubscriber.repointMerged,
      BillsSubscriber.applyDecisions,
      BillsSubscriber.recordOrders,
      BillsInventoryLink.clearReceipts,
      BillLedgerLink.postBills,
    ],
    { concurrency: 1 },
  ),
  numbered: [[Bill.documentType, "BILL-{#}"]],
  approved: [Bill.ENTITY],
  accounts: [{ code: "2000", name: "Accounts payable", kind: "liability", isControl: true }],
  mapped: [
    [BillLedgerLink.purposes.payable, "2000"],
    [BillLedgerLink.purposes.priceVariance, "5200"],
    [BillLedgerLink.purposes.expense, "6000"],
  ],
});
