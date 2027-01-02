/**
 * The subscriber between bills and inventory, which finds what goods were
 * billed for beyond what they came at. It is in a file of its own so that a
 * host without the inventory module need not load it.
 *
 * See {@link clearReceipts} for an example.
 *
 * @module
 */

import type { LookUp } from "../LookUp.js";
import { asSystem } from "../internal/asSystem.js";
import * as PurchaseOrders from "@thomasfosterau/effect-biz/purchasing/PurchaseOrders";
import * as PurchaseReturns from "@thomasfosterau/effect-biz/purchasing/PurchaseReturns";
import * as Receipts from "@thomasfosterau/effect-biz/inventory/Receipts";
import * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BillEvent from "@thomasfosterau/effect-biz/bills/BillEvent";
import type * as Bill from "@thomasfosterau/effect-biz/bills/Bill";
import * as ClearingEvent from "@thomasfosterau/effect-biz/bills/ClearingEvent";
import * as BillLedgerLink from "@thomasfosterau/effect-biz/bills/LedgerLink";
import { Clearing } from "@thomasfosterau/effect-biz/bills/ProviderInternal";
import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as InventoryLedgerLink from "@thomasfosterau/effect-biz/inventory/LedgerLink";
import type * as StockMove from "@thomasfosterau/effect-biz/inventory/StockMove";
import * as StockReceipt from "@thomasfosterau/effect-biz/inventory/StockReceipt";
import * as StockRecord from "@thomasfosterau/effect-biz/inventory/StockRecord";
import * as ValuationEvent from "@thomasfosterau/effect-biz/inventory/ValuationEvent";
import type * as WaitingPostings from "@thomasfosterau/effect-biz/ledger/WaitingPostings";
import * as Money from "@thomasfosterau/effect-biz/Money";
import { dateAt, everyPage, fieldsOf } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
import * as PurchaseReturn from "@thomasfosterau/effect-biz/purchasing/PurchaseReturn";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { type ClearingLine, OrderClearing } from "./internal/clearing.js";
import { BillStore, type WithoutBills } from "./internal/stores.js";

/** The subscriber's name, and that of the system principal it reads as. */
export const NAME = "bills.clear-receipts";

/** What this link asks of purchasing and inventory. Allow it with `LookUp.policies`. */
export const lookUp: LookUp = {
  name: NAME,
  actions: [
    PurchaseOrders.actions.action("read"),
    PurchaseReturns.actions.action("read"),
    Receipts.actions.action("read"),
    Stock.actions.action("read"),
  ],
};

/** Goods of an order's line that came, or went back. */
interface Arrived {
  readonly orderId: PurchaseOrder.PurchaseOrderId;
  readonly lineId: PurchaseOrder.LineId;
  readonly quantity: BigDecimal.BigDecimal;
  readonly value: BigDecimal.BigDecimal;
}

const orderNamed = Schema.decodeUnknownOption(PurchaseOrder.PurchaseOrderId);
const lineNamed = Schema.decodeUnknownOption(PurchaseOrder.LineId);
const returnNamed = Schema.decodeUnknownOption(PurchaseReturn.PurchaseReturnId);
const receiptNamed = Schema.decodeUnknownOption(StockReceipt.ReceiptId);

const isSupplier = (place: StockRecord.Place) =>
  !StockRecord.isLocation(place) && place.outside === "supplier";

const ordersOf = (ordered: ReadonlyArray<Bill.OrderLink>) =>
  Array.dedupe(Array.map(ordered, ({ orderId }) => orderId));

const dependencies = Effect.all(
  {
    bills: BillStore,
    orders: Effect.service(PurchaseOrders.PurchaseOrders),
    returns: Effect.service(PurchaseReturns.PurchaseReturns),
    receipts: Effect.service(Receipts.Receipts),
    stock: Effect.service(Stock.Stock),
    companies: Company.CompanyRepository,
    recorder: EventRecorder.EventRecorder,
  },
  { concurrency: 1 },
);

const clearing = Effect.map(
  dependencies,
  ({ bills, orders, returns, receipts, stock, companies, recorder }) => {
    /** The order's line that a move is for: that of its receipt or its return, or the one that the move itself names. */
    const orderLineOf = Effect.fnUntraced(function* ({ source }: StockMove.StockMove) {
      const named = Option.flatMap(source, ({ kind, id, lineId }) =>
        Option.map(Option.fromUndefinedOr(lineId), (line) => ({ kind, id, line })),
      );
      if (Option.isNone(named)) return Option.none();
      const { kind, id, line } = named.value;
      if (kind === PurchaseOrder.ENTITY) {
        return Option.all({ orderId: orderNamed(id), lineId: lineNamed(line) });
      }
      if (kind === PurchaseReturn.ENTITY) {
        const returnId = returnNamed(id);
        if (Option.isNone(returnId)) return Option.none();
        const sent = yield* asSystem(
          NAME,
          "PurchaseReturns",
        )(returns.get(returnId.value)).pipe(
          Effect.asSome,
          Effect.catchTag("NotFound", () => Effect.succeedNone),
        );
        return Option.flatMap(sent, ({ orderId, lines }) =>
          Option.map(
            Array.findFirst(lines, (each) => each.id === line),
            ({ lineId }) => ({ orderId, lineId }),
          ),
        );
      }
      const receiptId = kind === StockReceipt.ENTITY ? receiptNamed(id) : Option.none();
      if (Option.isNone(receiptId)) return Option.none();
      const found = yield* asSystem(
        NAME,
        "Receipts",
      )(receipts.get(receiptId.value)).pipe(
        Effect.asSome,
        Effect.catchTag("NotFound", () => Effect.succeedNone),
      );

      return Option.gen(function* () {
        const receipt = yield* found;
        const origin = yield* Option.filter(
          receipt.origin,
          (each) => each.kind === "purchase-order",
        );
        const { sourceLineId } = yield* Array.findFirst(receipt.lines, (each) => each.id === line);

        return {
          orderId: yield* orderNamed(origin.id),
          lineId: yield* Option.flatMap(sourceLineId, lineNamed),
        };
      });
    });

    /** What of a posting came from suppliers for an order, or went back. */
    const arrivedOf = Effect.fnUntraced(function* (
      entries: Effect.Success<
        ReturnType<typeof ValuationEvent.Posted.decode>
      >["payload"]["entries"],
    ) {
      const wanted = Array.flatMap(entries, ({ kind, moveId }) =>
        kind === "in" || kind === "out" ? Option.toArray(moveId) : [],
      );
      const found = Array.isReadonlyArrayNonEmpty(wanted)
        ? yield* everyPage((page) =>
            asSystem(NAME, "Stock")(stock.moves({ in: { id: wanted } }, page)),
          ).pipe(Effect.catchTag("ValidationError", Effect.die))
        : [];
      const supplied = Array.filter(found, ({ from, to }) => isSupplier(from) || isSupplier(to));
      const arrived = yield* Effect.forEach(
        supplied,
        (move) =>
          Effect.map(
            orderLineOf(move),
            Option.match({
              onNone: () => [],
              onSome: (line): ReadonlyArray<Arrived> =>
                Array.flatMap(entries, ({ kind, moveId, quantity, total, variance }) =>
                  (kind === "in" || kind === "out") && Option.contains(moveId, move.id)
                    ? [
                        {
                          ...line,
                          quantity,
                          value: BigDecimal.sum(total.amount, variance.amount),
                        },
                      ]
                    : [],
                ),
            }),
          ),
        { concurrency: 1 },
      );

      return Array.flatten(arrived);
    });

    /** Brings what is posted of an order in step with what came of it and what was billed. */
    const settle = Effect.fnUntraced(function* (
      orderId: PurchaseOrder.PurchaseOrderId,
      arrived: ReadonlyArray<Arrived>,
      on: (
        company: Company.Company,
      ) => Effect.Effect<CalendarDate.CalendarDate, BizError.BusinessRuleViolation>,
    ) {
      const order = yield* asSystem(NAME, "PurchaseOrders")(orders.get(orderId));
      // Read before the bills, so that whoever reads fewer of them conflicts.
      const current = yield* bills.clearings.of(orderId);
      const found = yield* everyPage((page) =>
        bills.find({ eq: { companyId: order.companyId }, orderIds: [orderId] }, page),
      );
      const company = yield* companies.get(order.companyId);
      const { baseCurrency } = company;
      const policy = new Rounding.RoundingPolicy({
        mode: "half-from-zero",
        scale: Currency.minorUnits(baseCurrency),
      });

      const before = Option.match(current, { onNone: () => [], onSome: ({ lines }) => lines });
      const settled = Array.map(
        Array.filter(order.lines, ({ kind }) => kind === "goods"),
        (line) => {
          const was = Option.getOrElse(
            Array.findFirst(before, ({ lineId }) => lineId === line.id),
            (): ClearingLine => ({
              lineId: line.id,
              received: Decimal.zero,
              value: Decimal.zero,
              adjusted: Decimal.zero,
            }),
          );
          const came = Array.filter(arrived, ({ lineId }) => lineId === line.id);
          const received = BigDecimal.sumAll([
            was.received,
            ...Array.map(came, ({ quantity }) => quantity),
          ]);
          const value = BigDecimal.sumAll([was.value, ...Array.map(came, (each) => each.value)]);
          const adjusted = Clearing.adjustmentOf(
            { received, value, ...Clearing.billedOf(found, orderId, line) },
            policy,
          );
          return {
            line: { lineId: line.id, received, value, adjusted },
            varied: {
              lineId: line.id,
              variantId: line.variantId,
              dimensions: line.dimensions,
              amount: Money.make(BigDecimal.subtract(adjusted, was.adjusted), baseCurrency),
            },
          };
        },
      );
      const varied = Array.filter(
        Array.map(settled, (each) => each.varied),
        ({ amount: { amount } }) => !BigDecimal.isZero(amount),
      );
      if (!Array.isReadonlyArrayNonEmpty(arrived) && !Array.isReadonlyArrayNonEmpty(varied)) return;

      const lines = Array.map(settled, ({ line }) => line);
      const { version } = yield* Option.match(current, {
        onNone: () =>
          Effect.tap(Audit.created, (audit) =>
            bills.clearings.insert(new OrderClearing({ id: orderId, lines, audit })),
          ),
        onSome: (each) =>
          Effect.map(
            bills.clearings.update(new OrderClearing({ ...fieldsOf(each), lines })),
            ({ audit }) => audit,
          ),
      });
      if (!Array.isReadonlyArrayNonEmpty(varied)) return;
      yield* recorder.record(
        ClearingEvent.Varied.of({
          aggregate: { kind: ClearingEvent.AGGREGATE, id: orderId, version },
          payload: {
            companyId: order.companyId,
            orderId,
            date: yield* on(company),
            lines: varied,
          },
        }),
      );
    });

    return { arrivedOf, settle };
  },
);

/**
 * Compares what goods were billed for with what they came at, whenever either
 * changes, and records `bills.goods.varied` with the difference, which
 * `LedgerLink.postBills` posts. Goods that were all billed leave nothing
 * received and not billed, in however many parts they came and were billed.
 *
 * It counts from the first event it is given, so give it to the `Dispatcher`
 * from the start. Goods that go back to a supplier count when purchasing's
 * `PurchaseReturns` sends them, and when a move names the order's line itself:
 * a source of kind `PurchaseOrder`, with its `id` and `lineId`.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect";
 * import * as InventoryLink from "@thomasfosterau/effect-biz-orm/bills/InventoryLink";
 * import * as LedgerLink from "@thomasfosterau/effect-biz/bills/LedgerLink";
 *
 * // Give both to the host's `Dispatcher` with the others.
 * export const subscribers = Effect.all([InventoryLink.clearReceipts, LedgerLink.postBills]);
 *
 * // And both to its `WaitingPostings.layer`.
 * export const posters = Effect.all([InventoryLink.poster, LedgerLink.poster]);
 * ```
 */
export const clearReceipts: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<WithoutBills<Effect.Services<typeof clearing>>>
> = Subscriber.make(
  NAME,
  [BillEvent.Approved, BillEvent.Voided, ValuationEvent.Posted],
  Effect.fnUntraced(function* (event) {
    const { arrivedOf, settle } = yield* clearing;
    yield* Match.value(event).pipe(
      Match.discriminatorsExhaustive("type")({
        [BillEvent.Approved.type]: ({ payload: { ordered, date } }) =>
          Effect.forEach(
            ordersOf(ordered),
            (orderId) => settle(orderId, [], () => Effect.succeed(date)),
            { concurrency: 1, discard: true },
          ),
        [BillEvent.Voided.type]: ({ payload: { ordered, wasApproved }, occurredAt }) =>
          Effect.forEach(
            wasApproved ? ordersOf(ordered) : [],
            (orderId) => settle(orderId, [], (company) => dateAt(company, occurredAt)),
            { concurrency: 1, discard: true },
          ),
        [ValuationEvent.Posted.type]: ({ payload: { entries }, occurredAt }) =>
          Effect.gen(function* () {
            const arrived = yield* arrivedOf(entries);
            yield* Effect.forEach(
              Record.values(Array.groupBy(arrived, ({ orderId }) => orderId)),
              (each) => settle(each[0].orderId, each, (company) => dateAt(company, occurredAt)),
              { concurrency: 1, discard: true },
            );
          }),
      }),
    );
  }),
).pipe(BillStore.provide);

/**
 * The subscriber's place in the host's `WaitingPostings.layer`, so that no
 * period closes on a difference that is still to be found in it.
 */
export const poster: Effect.Effect<WaitingPostings.Poster, never, Company.CompanyRepository> =
  Effect.zipWith(BillLedgerLink.poster, InventoryLedgerLink.poster, (bills, inventory) => ({
    name: NAME,
    events: [
      ...Array.filter(bills.events, ({ type }) => type !== ClearingEvent.Varied.type),
      ...inventory.events,
    ],
  }));
