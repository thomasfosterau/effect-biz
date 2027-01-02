/**
 * What sales and support tickets do together: staff start a return, or a
 * replacement, from a ticket, and a customer sees the orders and returns on
 * their own tickets. It is in a file of its own so that a host without the
 * sales module need not load it. Neither module knows of the other.
 *
 * See {@link TicketOrders} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as PartyAccess from "@thomasfosterau/effect-biz/party/PartyAccess";
import type * as TimelineSource from "@thomasfosterau/effect-biz/party/TimelineSource";
import { everyPage, fieldsOf } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Line from "@thomasfosterau/effect-biz/sales/Line";
import * as SalesOrder from "@thomasfosterau/effect-biz/sales/SalesOrder";
import * as SalesOrders from "@thomasfosterau/effect-biz/sales/SalesOrders";
import * as SalesReturn from "@thomasfosterau/effect-biz/sales/SalesReturn";
import * as SalesReturns from "@thomasfosterau/effect-biz/sales/SalesReturns";
import * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
import type * as TicketRecords from "@thomasfosterau/effect-biz/service/TicketRecords";
import * as Tickets from "@thomasfosterau/effect-biz/service/Tickets";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { asSystem } from "../internal/asSystem.js";
import type { LookUp } from "../LookUp.js";

/** What {@link customerRecords} asks of parties and sales. Allow it with `LookUp.policies`. */
export const lookUp: LookUp = {
  name: "service.show-sales",
  actions: [
    Parties.actions.action("list"),
    SalesOrders.actions.action("list"),
    SalesReturns.actions.action("list"),
  ],
};

/** What to send a customer again, for nothing. */
export const ReplacementInput = Schema.Struct({
  /** The order, which is on the ticket. */
  orderId: SalesOrder.SalesOrderId,
  /** What of it. */
  lines: Schema.Array(
    Schema.Struct({
      /** The order's line. */
      lineId: Line.LineId,
      /** How much, in the line's unit: no more than was ordered. */
      quantity: Line.PositiveDecimal,
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(Line.maxLines)),
  /** Why it costs nothing, for the order's lines. */
  reason: Line.Text,
});

/** What to send a customer again, for nothing. */
export type ReplacementInput = typeof ReplacementInput.Type;

/** What starting one fails with: what the ticket's service, or sales', refuses. */
export type StartError = SalesOrders.ChangeError;

/** What {@link TicketOrders} does. */
export interface Starting {
  /**
   * Asks to send back some of an order that is on the ticket
   * (`service.order-not-linked`), as `SalesReturns.request` does, and puts the
   * return on the ticket. While a return started from the ticket for that
   * order is under way, it answers with that one, whatever was asked for.
   */
  readonly requestReturn: (
    ticketId: Ticket.TicketId,
    input: SalesReturn.RequestInput,
  ) => Effect.Effect<SalesReturn.SalesReturn, StartError, Parties.CallContext>;
  /**
   * Drafts an order that sends some of an order on the ticket again, at no
   * price, and puts it on the ticket. Nothing comes back: what does is a
   * return's to replace. While a replacement started from the ticket for that
   * order is under way, it answers with that one.
   */
  readonly draftReplacement: (
    ticketId: Ticket.TicketId,
    input: ReplacementInput,
  ) => Effect.Effect<SalesOrder.SalesOrder, StartError, Parties.CallContext>;
}

/**
 * Starts returns and replacement orders from tickets.
 *
 * It does everything as the caller, by the services' own permissions:
 * `ticket:read`, `ticket:link-record`, `sales-order:read`, and
 * `sales-return:read` and `sales-return:create` for a return, or
 * `sales-order:create` and `sales-order:override-price` for a replacement.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect";
 * import * as SalesLink from "@thomasfosterau/effect-biz-orm/service/SalesLink";
 * import type * as SalesReturn from "@thomasfosterau/effect-biz/sales/SalesReturn";
 * import type * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
 *
 * // Serve it from a route of the host's own, for its support desk.
 * export const sendBack = (ticketId: Ticket.TicketId, input: SalesReturn.RequestInput) =>
 *   Effect.flatMap(SalesLink.TicketOrders, (orders) => orders.requestReturn(ticketId, input));
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class TicketOrders extends Context.Service<TicketOrders, Starting>()(
  "@effect-biz/orm/service/SalesLink/TicketOrders",
) {}

const orderNamed = Schema.decodeUnknownOption(SalesOrder.SalesOrderId);
const returnNamed = Schema.decodeUnknownOption(SalesReturn.SalesReturnId);

const orderRef = (id: SalesOrder.SalesOrderId): TimelineSource.RecordRef => ({
  type: SalesOrder.ENTITY,
  id,
});

const isReturnOver = ({ status }: SalesReturn.SalesReturn) =>
  status === "completed" || status === "rejected";

const isOrderOver = ({ status, audit }: SalesOrder.SalesOrder) =>
  status === "fulfilled" ||
  status === "closed" ||
  status === "cancelled" ||
  Option.isSome(audit.archivedAt);

const refused = (code: string, reason: string) =>
  Effect.fail(new BizError.BusinessRuleViolation({ code: `service.${code}`, reason }));

/** What a replacement has of a line of the order that it replaces. */
const replacing = Effect.fnUntraced(function* (
  { currency, lines }: SalesOrder.SalesOrder,
  { lineId, quantity }: ReplacementInput["lines"][number],
  reason: Line.Text,
) {
  const line = yield* Effect.mapError(
    Effect.fromOption(Array.findFirst(lines, ({ id }) => id === lineId)),
    () =>
      new BizError.BusinessRuleViolation({
        code: "service.not-replaceable",
        reason: "The order has no such line",
      }),
  );
  if (BigDecimal.isGreaterThan(quantity, line.quantity.amount)) {
    return yield* refused("not-replaceable", "No more is sent again than was ordered");
  }
  const input: Line.LineInput = {
    ...Option.match(line.variantId, {
      onNone: () => ({
        description: line.description,
        ...(Option.isSome(line.taxCategory) && { taxCategory: line.taxCategory.value }),
      }),
      onSome: (variantId) => ({ variantId, selections: line.selections }),
    }),
    quantity: new Quantity.Quantity({ ...fieldsOf(line.quantity), amount: quantity }),
    unitPrice: Money.make(Decimal.zero, currency),
    priceReason: reason,
    isDropship: line.kind === "dropship",
  };

  return input;
});

const make = Effect.fnUntraced(function* () {
  const tickets = yield* Tickets.Tickets;
  const orders = yield* SalesOrders.SalesOrders;
  const returns = yield* SalesReturns.SalesReturns;
  const unitOfWork = yield* UnitOfWork.UnitOfWork;

  /**
   * Starts a record from an order on a ticket, in one unit of work. Two that
   * start at once both change the ticket, so that one of them starts again
   * and finds the other's.
   */
  const start = <A extends { readonly id: string }, E, R>(
    ticketId: Ticket.TicketId,
    orderId: SalesOrder.SalesOrderId,
    of: {
      readonly type: string;
      /** The one with this id, unless it is over. */
      readonly underWay: (id: string) => Effect.Effect<Option.Option<A>, E, R>;
      readonly begin: Effect.Effect<A, E, R>;
    },
  ) =>
    UnitOfWork.within(
      unitOfWork,
      Effect.gen(function* () {
        const ticket = yield* tickets.get(ticketId);
        const startedFrom = orderRef(orderId);
        const records = Ticket.recordsOf(ticket);
        if (!Array.some(records, ({ record }) => Equal.equals(record, startedFrom))) {
          return yield* refused("order-not-linked", "Put the order on the ticket first");
        }
        const started = yield* Effect.forEach(
          Array.filter(
            records,
            (link) =>
              link.record.type === of.type &&
              link.record.system === undefined &&
              Option.exists(link.startedFrom, Equal.equals(startedFrom)),
          ),
          ({ record }) => of.underWay(record.id),
          { concurrency: 1 },
        );
        const going = Array.head(Array.getSomes(started));
        if (Option.isSome(going)) return going.value;
        const made = yield* of.begin;
        yield* tickets.linkRecord(
          ticketId,
          { record: { type: of.type, id: made.id }, startedFrom },
          ticket.audit.version,
        );

        return made;
      }),
    );

  return TicketOrders.of({
    requestReturn: Effect.fn("TicketOrders.requestReturn")(function* (ticketId, input) {
      return yield* start(ticketId, input.orderId, {
        type: SalesReturn.ENTITY,
        underWay: (id) =>
          Effect.map(
            Effect.transposeOption(Option.map(returnNamed(id), returns.get)),
            Option.filter((each) => !isReturnOver(each)),
          ),
        begin: returns.request(input),
      });
    }),
    draftReplacement: Effect.fn("TicketOrders.draftReplacement")(function* (ticketId, raw) {
      const input = yield* BizError.decodeUnknown(Schema.toType(ReplacementInput))(raw);
      return yield* start(ticketId, input.orderId, {
        type: SalesOrder.ENTITY,
        underWay: (id) =>
          Effect.map(
            Effect.transposeOption(Option.map(orderNamed(id), orders.get)),
            Option.filter((each) => !isOrderOver(each)),
          ),
        begin: Effect.gen(function* () {
          const order = yield* orders.get(input.orderId);
          const lines = yield* Effect.forEach(
            input.lines,
            (line) => replacing(order, line, input.reason),
            { concurrency: 1 },
          );
          return yield* orders
            .create({
              customerId: order.customerId,
              billToId: order.billTo.partyId,
              shipToId: order.shipTo.partyId,
              currency: order.currency,
              isTaxInclusive: order.isTaxInclusive,
              shouldShipComplete: order.shouldShipComplete,
              ...(Option.isSome(order.contactId) && { contactId: order.contactId.value }),
              ...(Option.isSome(order.salesRepId) && { salesRepId: order.salesRepId.value }),
              ...(Option.isSome(order.channel) && { channel: order.channel.value }),
              ...(Option.isSome(order.warehouseId) && { warehouseId: order.warehouseId.value }),
              lines,
            })
            .pipe(Tenancy.withCompany(order.companyId));
        }),
      });
    }),
  });
});

/** {@link TicketOrders}, over the services of both modules, which must share a unit of work. */
export const layer: Layer.Layer<
  TicketOrders,
  never,
  Tickets.Tickets | SalesOrders.SalesOrders | SalesReturns.SalesReturns | UnitOfWork.UnitOfWork
> = Layer.effect(TicketOrders, make());

/** The ids of some kind of record of this host's own. */
const idsOf = <Id extends string>(
  records: ReadonlyArray<TimelineSource.RecordRef>,
  type: string,
  named: (id: string) => Option.Option<Id>,
) =>
  Array.getSomes(
    Array.map(records, (record) =>
      record.type === type && record.system === undefined ? named(record.id) : Option.none(),
    ),
  );

const as = (service: string) => asSystem(lookUp.name, service);

const checking = Effect.fnUntraced(function* (): Effect.fn.Return<
  TicketRecords.Check,
  never,
  Parties.Parties | SalesOrders.SalesOrders | SalesReturns.SalesReturns
> {
  const parties = yield* Parties.Parties;
  const orders = yield* SalesOrders.SalesOrders;
  const returns = yield* SalesReturns.SalesReturns;

  return Effect.fn("SalesLink.customerRecords")(
    function* (records) {
      const orderIds = idsOf(records, SalesOrder.ENTITY, orderNamed);
      const returnIds = idsOf(records, SalesReturn.ENTITY, returnNamed);
      if (Array.isReadonlyArrayEmpty(orderIds) && Array.isReadonlyArrayEmpty(returnIds)) return [];
      const account = yield* Auth.Authorizer.CurrentPrincipal;
      const { items } = yield* as("Parties")(parties.find({ account }, { limit: 1 }));
      const customerId = Array.flatMap(items, ({ id, relationships }) => [
        id,
        ...Array.flatMap(relationships, ({ kind, role, partyId }) =>
          kind === "contact-of" && Option.contains(role, PartyAccess.MANAGER) ? [partyId] : [],
        ),
      ]);
      if (Array.isReadonlyArrayEmpty(customerId)) return [];
      const ownOrders = Array.isReadonlyArrayNonEmpty(orderIds)
        ? yield* everyPage((page) =>
            as("SalesOrders")(orders.find({ in: { id: orderIds, customerId } }, page)),
          )
        : [];
      const ownReturns = Array.isReadonlyArrayNonEmpty(returnIds)
        ? yield* everyPage((page) =>
            as("SalesReturns")(returns.find({ in: { id: returnIds, customerId } }, page)),
          )
        : [];

      return [
        ...Array.map(
          Array.filter(ownOrders, ({ status }) => status !== "draft"),
          ({ id }) => orderRef(id),
        ),
        ...Array.map(ownReturns, ({ id }) => ({ type: SalesReturn.ENTITY, id })),
      ];
    },
    Effect.catchTag("ValidationError", Effect.die),
  );
});

/**
 * Shows a customer the sales orders and returns on their tickets that are
 * their own, or those of an organisation that they manage. An order that is
 * still a draft is the staff's business, and is left out.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect";
 * import * as Layer from "effect/Layer";
 * import * as Service from "@thomasfosterau/effect-biz-orm/service/Service";
 * import * as SalesLink from "@thomasfosterau/effect-biz-orm/service/SalesLink";
 * import * as TicketRecords from "@thomasfosterau/effect-biz/service/TicketRecords";
 *
 * const records = TicketRecords.layer(Effect.all([SalesLink.customerRecords]));
 *
 * export const layer = Service.layer().pipe(Layer.provide(records));
 * ```
 */
export const customerRecords: Effect.Effect<
  TicketRecords.Check,
  never,
  Parties.Parties | SalesOrders.SalesOrders | SalesReturns.SalesReturns
> = checking();
