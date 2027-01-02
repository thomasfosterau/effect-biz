/** Writes orders: what the services that make them, or change their lines, share. */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Kit from "@thomasfosterau/effect-biz/catalogue/Kit";
import * as Kits from "@thomasfosterau/effect-biz/catalogue/Kits";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import type * as Profile from "@thomasfosterau/effect-biz/party/Profile";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Line from "@thomasfosterau/effect-biz/sales/Line";
import * as SalesOrder from "@thomasfosterau/effect-biz/sales/SalesOrder";
import * as SalesOrderEvent from "@thomasfosterau/effect-biz/sales/SalesOrderEvent";
import { type Document, Orders } from "@thomasfosterau/effect-biz/sales/ProviderInternal";
import { drafter } from "./drafter.js";
import { SalesStores } from "./stores.js";
import {
  changer,
  documents,
  fieldsOf,
  happened,
} from "@thomasfosterau/effect-biz/ProviderInternal";

/** What changes an order that is stored, for services and subscribers alike. */
export const changingOrders = Effect.map(
  Effect.all(
    {
      repository: SalesStores.from("orders"),
      recorder: EventRecorder.EventRecorder,
      companies: Company.CompanyRepository,
      unitOfWork: UnitOfWork.UnitOfWork,
    },
    { concurrency: 1 },
  ),
  ({ repository, recorder, companies, unitOfWork }) => {
    const stored = documents(SalesOrder.ENTITY, repository, recorder);
    const store: typeof stored = {
      ...stored,
      // Whatever fulfils the last of an order, this is where it is said when.
      save: (current, decided) =>
        Effect.flatMap(Audit.stamp, (stamp) =>
          stored.save(current, Orders.dated(current, decided, stamp)),
        ),
    };
    return {
      repository,
      store,
      companies,
      unitOfWork,
      /** Stores what is decided of an order that is read, and records what happened. */
      change: changer(store, companies, unitOfWork),
    };
  },
);

/** An order's lines as those of any document. */
export const asDocument = <D extends { readonly lines: ReadonlyArray<SalesOrder.OrderLine> }>(
  order: D,
) => ({
  ...fieldsOf(order),
  lines: Array.map(order.lines, (line) => new Line.Line(fieldsOf(line))),
});

/** What only an order has, for one that is new. */
type Origin = Pick<SalesOrder.SalesOrder, "id"> &
  Partial<Pick<SalesOrder.SalesOrder, "quotationId" | "returnId" | "formerNumber">>;

const notStarted = {
  reserved: Decimal.zero,
  picked: Decimal.zero,
  shipped: Decimal.zero,
  delivered: Decimal.zero,
};

/** What makes new orders and new lines of them. */
export const writingOrders = Effect.map(
  Effect.all(
    {
      kits: Kits.Kits,
      numbers: NumberSequence.NumberSequences,
      drafts: drafter(SalesOrder.ENTITY),
      orders: changingOrders,
    },
    { concurrency: 1 },
  ),
  ({ kits, numbers, drafts, orders: { store } }) => {
    /** What is to be done for a line: a kit's components, or the thing itself. */
    const partsOf = Effect.fnUntraced(function* ({ variantId, quantity, selections }: Line.Line) {
      if (Option.isNone(variantId)) {
        return [{ ...notStarted, variantId, productId: Option.none(), quantity }];
      }
      const lines = yield* kits.explode({ variantId: variantId.value, quantity, selections });

      const needs = Kit.needsOf(lines);
      return Array.map(
        Array.dedupeWith(lines, (left, right) => left.variantId === right.variantId),
        (line) => ({
          ...notStarted,
          variantId: Option.some(line.variantId),
          productId: Option.some(line.productId),
          quantity: new Quantity.Quantity({
            amount: Option.getOrElse(
              HashMap.get(needs, line.variantId),
              () => line.quantity.amount,
            ),
            unit: line.quantity.unit,
          }),
        }),
      );
    });

    /** Priced lines as those of an order that nothing was done of yet. */
    const orderLines = (lines: ReadonlyArray<Line.Line>) =>
      Effect.forEach(
        lines,
        (line) =>
          Effect.map(
            partsOf(line),
            (parts) => new SalesOrder.OrderLine({ ...fieldsOf(line), ...Orders.untouched, parts }),
          ),
        { concurrency: 1 },
      );

    /** The points at which an order may be invoiced, each with an id. */
    const milestonesOf = (given: SalesOrder.CreateInput["milestones"] = []) =>
      Effect.forEach(
        given,
        ({ dueOn, ...milestone }) =>
          Effect.map(drafts.generate(SalesOrder.MilestoneId), (id) => ({
            ...milestone,
            id,
            dueOn: Option.fromUndefinedOr(dueOn),
            completed: Option.none(),
          })),
        { concurrency: 1 },
      );

    /** A new draft under the next number, which is not stored yet. */
    const draft = Effect.fnUntraced(function* (
      drafted: Document,
      input: SalesOrder.FromQuotationInput,
      profile: Option.Option<Profile.CustomerProfile>,
      {
        id,
        quotationId = Option.none(),
        returnId = Option.none(),
        formerNumber = Option.none(),
      }: Origin,
    ) {
      return new SalesOrder.SalesOrder({
        ...drafted,
        id,
        number: yield* numbers.next(drafted.companyId, SalesOrder.documentType),
        formerNumber,
        customerReference: Option.fromUndefinedOr(input.customerReference),
        requestedOn: Option.fromUndefinedOr(input.requestedOn),
        warehouseId: Option.fromUndefinedOr(input.warehouseId),
        shippingMethod: Option.orElse(Option.fromUndefinedOr(input.shippingMethod), () =>
          Option.flatMap(profile, ({ shippingMethod }) => shippingMethod),
        ),
        shouldShipComplete:
          input.shouldShipComplete ??
          Option.getOrElse(
            Option.flatMap(profile, ({ shouldShipComplete }) => shouldShipComplete),
            () => false,
          ),
        quotationId,
        returnId,
        lines: yield* orderLines(drafted.lines),
        status: "draft",
        confirmed: Option.none(),
        isReleased: false,
        fulfilled: Option.none(),
        cancelled: Option.none(),
        closed: Option.none(),
        holds: [],
        amendments: [],
        invoicing:
          input.invoicing ??
          Option.getOrElse(
            Option.flatMap(profile, ({ invoicing }) => invoicing),
            () => "on-shipment" as const,
          ),
        milestones: yield* milestonesOf(input.milestones),
        invoiceRequests: [],
        credits: [],
        paymentStatus: Option.none(),
        audit: yield* Audit.created,
      });
    });

    return {
      drafts,
      orderLines,
      milestonesOf,
      draft,
      /** Stores a new draft; the caller opens the transaction. */
      open: Effect.fnUntraced(function* (...args: Parameters<typeof draft>) {
        const next = yield* draft(...args);
        return yield* store.insert({
          next,
          events: [
            happened(SalesOrderEvent.Created, {
              ...SalesOrderEvent.payloadOf(next),
              quotationId: next.quotationId,
            }),
          ],
        });
      }),
    };
  },
);
