import * as SalesStorage from "@thomasfosterau/effect-biz-orm/sales/Sales";
import * as SalesSubscriber from "@thomasfosterau/effect-biz-orm/sales/SalesSubscriber";
import * as Invoicing from "@thomasfosterau/effect-biz/sales/Invoicing";
import * as Quotation from "@thomasfosterau/effect-biz/sales/Quotation";
import * as QuotationEvent from "@thomasfosterau/effect-biz/sales/QuotationEvent";
import * as Quotations from "@thomasfosterau/effect-biz/sales/Quotations";
import * as SalesOrder from "@thomasfosterau/effect-biz/sales/SalesOrder";
import * as SalesOrderEvent from "@thomasfosterau/effect-biz/sales/SalesOrderEvent";
import * as SalesOrders from "@thomasfosterau/effect-biz/sales/SalesOrders";
import * as SalesReports from "@thomasfosterau/effect-biz/sales/SalesReports";
import * as SalesReturn from "@thomasfosterau/effect-biz/sales/SalesReturn";
import * as SalesReturnEvent from "@thomasfosterau/effect-biz/sales/SalesReturnEvent";
import * as SalesReturns from "@thomasfosterau/effect-biz/sales/SalesReturns";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Module from "./Module.ts";

/** What staff do every day. */
const daily = [
  Quotations.actions,
  SalesOrders.actions,
  Invoicing.actions,
  SalesReturns.actions,
  SalesReports.actions,
];

export const sales = Module.make({
  catalogues: daily,
  staff: Module.every(daily),
  systems: [
    SalesStorage.lookUp,
    // What adds up what was ordered.
    {
      name: SalesReports.NAME,
      actions: [SalesOrders.actions.action("read"), SalesOrders.actions.action("list")],
    },
  ],
  trail: Array.flatten([
    QuotationEvent.auditTrail,
    SalesOrderEvent.auditTrail,
    SalesReturnEvent.auditTrail,
  ]),
  subscribers: Effect.all(
    [
      SalesSubscriber.repointMerged,
      SalesSubscriber.requestInvoices,
      SalesSubscriber.refreshProducts,
      SalesReports.projectBookings,
    ],
    { concurrency: 1 },
  ),
  numbered: [
    [Quotation.documentType, "Q-{#}"],
    [SalesOrder.documentType, "SO-{#}"],
    [SalesReturn.documentType, "RMA-{#}"],
  ],
  approved: [Quotation.ENTITY, SalesOrder.ENTITY, SalesReturn.ENTITY],
});
