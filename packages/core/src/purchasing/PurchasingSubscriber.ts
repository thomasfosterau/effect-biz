/**
 * The subscribers that keep purchasing's documents in step with the rest of
 * the business. A host gives those it wants to its `Dispatcher`.
 *
 * {@link applyDecisions} is needed for approvals to have an effect. Those that
 * {@link recordReceipts}, {@link recordBills} and {@link recordNeeds} make read
 * the events of whatever keeps the host's stock and accounts. What ties
 * purchasing to sales is in `./DropshipSubscriber`.
 *
 * @module
 */

import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Eq from "effect/Equal";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Audit from "../Audit.js";
import * as SupplierProduct from "../catalogue/SupplierProduct.js";
import * as SupplierProductEvent from "../catalogue/SupplierProductEvent.js";
import * as SupplierProductRepository from "../catalogue/SupplierProductRepository.js";
import type * as DomainEvent from "../DomainEvent.js";
import * as EventRecorder from "../EventRecorder.js";
import type * as Party from "../party/Party.js";
import * as PartyEvent from "../party/PartyEvent.js";
import * as PartyRepository from "../party/PartyRepository.js";
import * as PartySnapshot from "../party/PartySnapshot.js";
import * as Subscriber from "../Subscriber.js";
import type * as Tenancy from "../Tenancy.js";
import * as ApprovalEvent from "../workflow/ApprovalEvent.js";
import type * as Document from "./Document.js";
import { netPriceOf } from "./internal/amounts.js";
import { fieldsOf } from "../internal/copying.js";
import * as Orders from "./internal/orders.js";
import { everyPage, expecting } from "../internal/service.js";
import * as Suggesting from "./internal/suggesting.js";
import * as Writing from "./internal/writing.js";
import * as PurchaseOrder from "./PurchaseOrder.js";
import * as PurchaseOrderEvent from "./PurchaseOrderEvent.js";
import * as PurchaseOrderRepository from "./PurchaseOrderRepository.js";
import * as PurchaseRequisition from "./PurchaseRequisition.js";
import * as PurchaseRequisitionRepository from "./PurchaseRequisitionRepository.js";
import * as RequestForQuotation from "./RequestForQuotation.js";
import * as RequestForQuotationRepository from "./RequestForQuotationRepository.js";
import * as Suggestion from "./Suggestion.js";
import * as SuggestionRepository from "./SuggestionRepository.js";

/** What changing an order or a requisition needs. */
type ChangingServices = Effect.Services<typeof Writing.changing>;

/** What making suggestions needs. */
type SuggestingServices = Effect.Services<typeof Suggesting.makeSuggesting>;

const outcomes = {
  "approval.approved": "approved",
  "approval.rejected": "rejected",
  "approval.withdrawn": "withdrawn",
} as const;

/**
 * Takes the decision on an approval request to the requisition or the order
 * that waits for it, or to the order's amendment. A decision on a request that
 * nothing waits for any more changes nothing.
 */
export const applyDecisions: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<ChangingServices>
> = Subscriber.make(
  "purchasing.apply-decisions",
  [ApprovalEvent.Approved, ApprovalEvent.Rejected, ApprovalEvent.Withdrawn],
  ({ type, actor, occurredAt, payload: { requestId, document } }) =>
    Effect.gen(function* () {
      const { changeOrder, changeRequisition, orderStore, requisitionStore } =
        yield* Writing.changing;
      const verdict = { requestId, outcome: outcomes[type] };
      const stamp = { at: occurredAt, by: actor.id };
      yield* Match.value(document.entityKind).pipe(
        Match.when(PurchaseOrder.ENTITY, () =>
          changeOrder(
            orderStore.load(PurchaseOrder.PurchaseOrderId.make(document.entityId)),
            (order, company) => Effect.succeed(Writing.settleOrder(order, verdict, stamp, company)),
          ),
        ),
        Match.when(PurchaseRequisition.ENTITY, () =>
          changeRequisition(
            requisitionStore.load(
              PurchaseRequisition.PurchaseRequisitionId.make(document.entityId),
            ),
            (requisition) => Effect.succeed(Writing.settleRequisition(requisition, verdict, stamp)),
          ),
        ),
        Match.orElse(() => Effect.void),
      );
    }),
);

/** What came of an order, as an event of another module says. */
export interface Receipt extends PurchaseOrder.ReceiveInput {
  /** The order. */
  readonly orderId: PurchaseOrder.PurchaseOrderId;
  /** What it says: something arrived, unless given. */
  readonly kind?: PurchaseOrder.ReceiptKind;
}

const recordable = [...Orders.active, "closed"] as const;

/**
 * Makes a subscriber that records what other modules' events say came of
 * orders: what a warehouse received, inspected or rejected.
 *
 * A `reference` counts once for each order, however often its event is
 * delivered: give it the id of the goods receipt. More than was ordered is
 * recorded too, as it happened.
 *
 * @example
 * ```ts
 * import { Schema } from "effect";
 * import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
 * import * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
 * import * as PurchasingSubscriber from "@thomasfosterau/effect-biz/purchasing/PurchasingSubscriber";
 *
 * const Received = DomainEvent.make(
 *   "warehouse.received",
 *   Schema.Struct({
 *     receiptId: Schema.String,
 *     orderId: PurchaseOrder.PurchaseOrderId,
 *     lines: PurchaseOrder.ReceiveInput.fields.lines,
 *   }),
 * );
 *
 * // Give it to the host's `Dispatcher` with the others.
 * export const recordReceipts = PurchasingSubscriber.recordReceipts(
 *   "acme.record-receipts",
 *   [Received],
 *   ({ payload: { receiptId, orderId, lines } }) => [{ orderId, reference: receiptId, lines }],
 * );
 * ```
 */
export const recordReceipts = <const Ds extends ReadonlyArray<DomainEvent.Any>>(
  name: string,
  events: Ds,
  receiptsOf: (event: DomainEvent.EventOf<Ds[number]>) => ReadonlyArray<Receipt>,
): Effect.Effect<Subscriber.Subscriber, never, Subscriber.Requirements<ChangingServices>> =>
  Subscriber.make(name, events, (event) =>
    Effect.gen(function* () {
      const { changeOrder, orderStore } = yield* Writing.changing;
      yield* Effect.forEach(
        receiptsOf(event),
        ({ orderId, kind = "arrived", reference, lines }) =>
          changeOrder(orderStore.load(orderId), (order) =>
            Effect.gen(function* () {
              yield* expecting(PurchaseOrder.ENTITY, order, recordable, "receive");
              const receipt = { kind, reference, lines: Arr.map(lines, Orders.receivedLine) };
              return yield* Effect.fromResult(
                Orders.received(order, receipt, yield* Audit.stamp, false),
              );
            }),
          ),
        { concurrency: 1, discard: true },
      );
    }),
  );

/** A bill or a credit note for an order, as an event of another module says. */
export interface Bill extends PurchaseOrder.BillInput {
  /** The order. */
  readonly orderId: PurchaseOrder.PurchaseOrderId;
}

/**
 * Makes a subscriber that records what other modules' events say was billed of
 * orders, as {@link recordReceipts} does for what arrived.
 */
export const recordBills = <const Ds extends ReadonlyArray<DomainEvent.Any>>(
  name: string,
  events: Ds,
  billsOf: (event: DomainEvent.EventOf<Ds[number]>) => ReadonlyArray<Bill>,
): Effect.Effect<Subscriber.Subscriber, never, Subscriber.Requirements<ChangingServices>> =>
  Subscriber.make(name, events, (event) =>
    Effect.gen(function* () {
      const { changeOrder, orderStore } = yield* Writing.changing;
      yield* Effect.forEach(
        billsOf(event),
        ({ orderId, kind = "bill", ...bill }) =>
          changeOrder(orderStore.load(orderId), (order) =>
            Effect.gen(function* () {
              yield* expecting(PurchaseOrder.ENTITY, order, recordable, "bill");
              const at = yield* DateTime.now;
              return yield* Effect.fromResult(Orders.billed(order, { ...bill, kind, at }));
            }),
          ),
        { concurrency: 1, discard: true },
      );
    }),
  );

/** What a company needs, as an event of another module says. */
export interface Needs extends Suggestion.SuggestInput {
  /** The company. */
  readonly companyId: Tenancy.CompanyId;
}

/**
 * Makes a subscriber that suggests what to order for what other modules'
 * events say is needed: stock that ran low, or what a plan buys.
 *
 * @example
 * ```ts
 * import { Schema } from "effect";
 * import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
 * import * as PurchasingSubscriber from "@thomasfosterau/effect-biz/purchasing/PurchasingSubscriber";
 * import * as Suggestion from "@thomasfosterau/effect-biz/purchasing/Suggestion";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const RanLow = DomainEvent.make(
 *   "warehouse.ran-low",
 *   Schema.Struct({ companyId: Tenancy.CompanyId, run: Schema.String, need: Suggestion.Need }),
 * );
 *
 * // Give it to the host's `Dispatcher` with the others.
 * export const recordNeeds = PurchasingSubscriber.recordNeeds(
 *   "acme.record-needs",
 *   [RanLow],
 *   ({ payload: { companyId, run, need } }) => [{ companyId, run, needs: [need] }],
 * );
 * ```
 */
export const recordNeeds = <const Ds extends ReadonlyArray<DomainEvent.Any>>(
  name: string,
  events: Ds,
  needsOf: (event: DomainEvent.EventOf<Ds[number]>) => ReadonlyArray<Needs>,
): Effect.Effect<Subscriber.Subscriber, never, Subscriber.Requirements<SuggestingServices>> =>
  Subscriber.make(name, events, (event) =>
    Effect.gen(function* () {
      const { suggest } = yield* Suggesting.makeSuggesting;
      yield* Effect.forEach(
        needsOf(event),
        ({ companyId, ...input }) => suggest(companyId, input),
        { concurrency: 1, discard: true },
      );
    }),
  );

const isOnSameTerms = (left: PurchaseOrder.OrderLine, right: PurchaseOrder.OrderLine) =>
  Eq.equals(left.supplierProductId, right.supplierProductId);

/**
 * Keeps what an order that was sent pays (`purchasing.order.sent`) as the last
 * price on the supplier's terms, which is what their next order costs when
 * they have no price that holds.
 */
export const recordLastPrices: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<
    | PurchaseOrderRepository.PurchaseOrderRepository
    | SupplierProductRepository.SupplierProductRepository
    | EventRecorder.EventRecorder
  >
> = Subscriber.make(
  "purchasing.record-last-prices",
  [PurchaseOrderEvent.Sent],
  ({ payload: { orderId } }) =>
    Effect.gen(function* () {
      const orders = yield* PurchaseOrderRepository.PurchaseOrderRepository;
      const terms = yield* SupplierProductRepository.SupplierProductRepository;
      const recorder = yield* EventRecorder.EventRecorder;
      const { lines, orderedOn: on } = yield* orders.get(orderId);
      const priced = Arr.dedupeWith(
        Arr.filter(lines, ({ supplierProductId }) => Option.isSome(supplierProductId)),
        isOnSameTerms,
      );
      yield* Effect.forEach(
        priced,
        Effect.fnUntraced(function* (line) {
          if (Option.isNone(line.supplierProductId)) return;
          const id = line.supplierProductId.value;
          const current = yield* terms.get(id);
          if (Audit.isArchived(current) || current.unit !== line.quantity.unit) return;
          const stored = yield* terms.update(
            new SupplierProduct.SupplierProduct({
              ...fieldsOf(current),
              lastPrice: Option.some({ price: netPriceOf(line), on }),
            }),
          );
          yield* recorder.record(
            SupplierProductEvent.Updated.of({
              aggregate: { kind: SupplierProduct.ENTITY, id, version: stored.audit.version },
              payload: {
                supplierProductId: id,
                supplierId: stored.supplierId,
                variantId: stored.variantId,
              },
            }),
          );
        }),
        { concurrency: 1, discard: true },
      );
    }),
);

/** The documents that a list of reads finds, each once. */
const naming = <A extends { readonly id: string }, E, R>(
  reads: ReadonlyArray<Effect.Effect<ReadonlyArray<A>, E, R>>,
) =>
  Effect.map(Effect.all(reads, { concurrency: 1 }), (found) =>
    Arr.dedupeWith(Arr.flatten(found), (left, right) => left.id === right.id),
  );

/**
 * Moves the documents of parties that were merged (`party.merged`) to the
 * party that has replaced them, whether they supply, need or receive. The
 * names and addresses on them stay as they were.
 *
 * An archived document stays as it is.
 */
export const repointMerged: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<
    | PurchaseOrderRepository.PurchaseOrderRepository
    | PurchaseRequisitionRepository.PurchaseRequisitionRepository
    | RequestForQuotationRepository.RequestForQuotationRepository
    | SuggestionRepository.SuggestionRepository
    | PartyRepository.PartyRepository
  >
> = Subscriber.make(
  "purchasing.repoint-merged-parties",
  [PartyEvent.Merged],
  ({ payload: { partyId, mergedIds } }) =>
    Effect.gen(function* () {
      const orders = yield* PurchaseOrderRepository.PurchaseOrderRepository;
      const requisitions = yield* PurchaseRequisitionRepository.PurchaseRequisitionRepository;
      const requests = yield* RequestForQuotationRepository.RequestForQuotationRepository;
      const suggestions = yield* SuggestionRepository.SuggestionRepository;
      const parties = yield* PartyRepository.PartyRepository;
      const { id: survivorId } = yield* PartyRepository.survivorOf(parties, partyId);
      const moved = (id: Party.PartyId) => (Arr.contains(mergedIds, id) ? survivorId : id);
      const movedIn = Option.map(moved);
      const snapshotOf = (snapshot: PartySnapshot.PartySnapshot) =>
        new PartySnapshot.PartySnapshot({
          ...fieldsOf(snapshot),
          partyId: moved(snapshot.partyId),
        });
      const destinationOf = Option.map((to: Document.Destination): Document.Destination =>
        "partyId" in to ? { ...to, partyId: moved(to.partyId) } : to,
      );
      const supplied = <E extends { readonly supplierId: Party.PartyId }>(each: E): E => ({
        ...each,
        supplierId: moved(each.supplierId),
      });
      yield* Effect.forEach(
        yield* naming([
          everyPage((page) => orders.find({ in: { supplierId: mergedIds } }, page)),
          everyPage((page) => orders.find({ customerIds: mergedIds }, page)),
        ]),
        (each) =>
          orders.update(
            new PurchaseOrder.PurchaseOrder({
              ...fieldsOf(each),
              supplierId: moved(each.supplierId),
              supplier: snapshotOf(each.supplier),
              shipTo: Option.map(each.shipTo, snapshotOf),
              deliverTo: destinationOf(each.deliverTo),
            }),
          ),
        { concurrency: 1, discard: true },
      );
      yield* Effect.forEach(
        yield* everyPage((page) => requisitions.find({ partyIds: mergedIds }, page)),
        (each) =>
          requisitions.update(
            new PurchaseRequisition.PurchaseRequisition({
              ...fieldsOf(each),
              requestedForId: movedIn(each.requestedForId),
              deliverTo: destinationOf(each.deliverTo),
              lines: Arr.map(each.lines, (line) => ({
                ...line,
                supplierId: movedIn(line.supplierId),
                deliverTo: destinationOf(line.deliverTo),
              })),
            }),
          ),
        { concurrency: 1, discard: true },
      );
      yield* Effect.forEach(
        yield* everyPage((page) => requests.find({ supplierIds: mergedIds }, page)),
        (each) =>
          requests.update(
            new RequestForQuotation.RequestForQuotation({
              ...fieldsOf(each),
              supplierIds: Arr.dedupe(Arr.map(each.supplierIds, moved)),
              quotes: Arr.map(each.quotes, supplied),
              lines: Arr.map(each.lines, (line) => ({
                ...line,
                award: Option.map(line.award, supplied),
              })),
            }),
          ),
        { concurrency: 1, discard: true },
      );
      yield* Effect.forEach(
        yield* everyPage((page) => suggestions.find({ supplierIds: mergedIds }, page)),
        (each) =>
          suggestions.update(
            new Suggestion.Suggestion({
              ...fieldsOf(each),
              supplierId: movedIn(each.supplierId),
              proposed: Option.map(each.proposed, supplied),
            }),
          ),
        { concurrency: 1, discard: true },
      );
    }),
);
