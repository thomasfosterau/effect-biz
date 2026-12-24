/**
 * What happens after a command: the relay that hands each stored event to the
 * modules that follow it, and the durable workflows.
 */
import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
import * as AudienceSubscriber from "@thomasfosterau/effect-biz/catalogue/AudienceSubscriber";
import * as SupplierProductSubscriber from "@thomasfosterau/effect-biz/catalogue/SupplierProductSubscriber";
import * as ActivitySubscriber from "@thomasfosterau/effect-biz/crm/ActivitySubscriber";
import * as ConsentSubscriber from "@thomasfosterau/effect-biz/crm/ConsentSubscriber";
import * as LeadSubscriber from "@thomasfosterau/effect-biz/crm/LeadSubscriber";
import * as OpportunitySubscriber from "@thomasfosterau/effect-biz/crm/OpportunitySubscriber";
import * as SegmentSubscriber from "@thomasfosterau/effect-biz/crm/SegmentSubscriber";
import * as InventorySubscriber from "@thomasfosterau/effect-biz/inventory/InventorySubscriber";
import * as PurchasingLink from "@thomasfosterau/effect-biz/inventory/PurchasingLink";
import * as SalesLink from "@thomasfosterau/effect-biz/inventory/SalesLink";
import * as DropshipSubscriber from "@thomasfosterau/effect-biz/purchasing/DropshipSubscriber";
import * as PurchasingSubscriber from "@thomasfosterau/effect-biz/purchasing/PurchasingSubscriber";
import * as SalesSubscriber from "@thomasfosterau/effect-biz/sales/SalesSubscriber";
import * as TicketSubscriber from "@thomasfosterau/effect-biz/service/TicketSubscriber";
import * as ApprovalWorkflow from "@thomasfosterau/effect-biz/workflow/ApprovalWorkflow";
import * as Engine from "@thomasfosterau/effect-biz/workflow/Engine";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

const own = Effect.all(
  [
    // Parties that were merged: whatever named one names the survivor.
    AudienceSubscriber.repointMerged,
    SupplierProductSubscriber.repointMerged,
    ActivitySubscriber.repointMerged,
    ConsentSubscriber.absorbMerged,
    LeadSubscriber.repointMerged,
    OpportunitySubscriber.repointMerged,
    SegmentSubscriber.repointMerged,
    TicketSubscriber.repointMerged,
    SalesSubscriber.repointMerged,
    PurchasingSubscriber.repointMerged,
    // From lead to invoice.
    ActivitySubscriber.followConverted,
    OpportunitySubscriber.noteActivities,
    OpportunitySubscriber.winAccepted,
    SalesSubscriber.requestInvoices,
    SalesSubscriber.refreshProducts,
    // From requisition to bill.
    PurchasingSubscriber.applyDecisions,
    PurchasingSubscriber.recordLastPrices,
    SupplierProductSubscriber.archiveDiscontinued,
    DropshipSubscriber.requestDropships,
    DropshipSubscriber.shipDropships,
    // Orders and stock.
    InventorySubscriber.applyDecisions,
    InventorySubscriber.evaluateRules,
    SalesLink.reserveOrders,
    SalesLink.recordFulfilment,
    SalesLink.recordDeliveries,
    SalesLink.receiveReturns,
    PurchasingLink.expectOrders,
    PurchasingLink.recordReceipts,
    PurchasingLink.requestPurchases,
  ],
  { concurrency: 1 },
);

const subscribers = Effect.map(
  Effect.all([own, ApprovalWorkflow.subscribers], { concurrency: 1 }),
  Arr.flatten,
);

/** The relay and the workflows, running for as long as the layer's scope is open. */
export const layer = (options: Dispatcher.Options = {}) =>
  Layer.merge(Dispatcher.layer(subscribers, options), ApprovalWorkflow.layer).pipe(
    Layer.provide(Engine.layer()),
  );
