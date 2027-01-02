/**
 * The sales order service: takes orders, confirms them, and changes them
 * until they are fulfilled and closed.
 *
 * Each command validates its input, asks effect-auth's `Authorizer` (one of
 * {@link actions}), and has the provider make its change and record its
 * events (`./SalesOrderEvent`) as one. `./Invoicing` says what of an order may
 * be invoiced.
 *
 * See {@link SalesOrders} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import * as CalendarDate from "../CalendarDate.js";
import { authorizing, validated } from "../internal/service.js";
import * as NumberSequence from "../NumberSequence.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import * as Party from "../party/Party.js";
import * as Quantity from "../Quantity.js";
import type * as Tenancy from "../Tenancy.js";
import * as Documents from "./internal/documents.js";
import * as Line from "./Line.js";
import type * as Quotation from "./Quotation.js";
import * as Quotations from "./Quotations.js";
import * as SalesOrder from "./SalesOrder.js";

const verbs = [
  "create",
  "read",
  "list",
  "update",
  "override-price",
  "confirm",
  "carry-over",
  "hold",
  "release",
  "amend",
  "cancel",
  "fulfil",
  "close",
  "reopen",
  "record-payment",
  "archive",
  "restore",
] as const;

/** What a caller may do with sales orders. */
export type Verb = (typeof verbs)[number];

/**
 * The actions this service authorises, on `SalesOrder::"<id>"` or
 * `SalesOrder::"*"`, for the host's `AuthorizationModel`. Setting a price or a
 * discount by hand asks for `override-price` too. `carry-over` passes by the
 * credit check and the limit on low prices, so give it only for a move from
 * another system.
 */
export const actions: Authorization.Catalogue<"sales-order", Verb> = Authorization.catalogue({
  resource: "sales-order",
  entityType: SalesOrder.ENTITY,
  verbs,
});

/** What a command fails with. */
export type ChangeError = Parties.CommandError | BizError.BusinessRuleViolation;

type Changed = Effect.Effect<SalesOrder.SalesOrder, ChangeError, Parties.CallContext>;

type FindError = BizError.Forbidden | BizError.Unavailable | BizError.ValidationError;

const { quantity: amount } = SalesOrder.Charge.fields;

/** A line of the order book: what is open of it, and how far it is. */
export const BookLine = Schema.Struct({
  /** The line. */
  lineId: Line.LineId,
  /** What it is, for staff. */
  description: Line.lineFields.description,
  /** Its variant's stock-keeping unit. */
  sku: Line.lineFields.sku,
  /** Where it is in its life. */
  status: SalesOrder.LineStatus,
  /** The unit of every quantity. */
  unit: Quantity.UnitCode,
  /** How much was ordered and not cancelled. */
  ordered: amount,
  /** How much is set aside in stock. */
  reserved: amount,
  /** How much was picked. */
  picked: amount,
  /** How much was shipped. */
  shipped: amount,
  /** How much was delivered. */
  delivered: amount,
});

/** A line of the order book. */
export type BookLine = typeof BookLine.Type;

/** An order with lines still to fulfil. */
export const BookEntry = Schema.Struct({
  /** The order. */
  orderId: SalesOrder.SalesOrderId,
  /** Its number. */
  number: NumberSequence.DocumentNumber,
  /** Whose it is. */
  customerId: Party.PartyId,
  /** Where it is in its life. */
  status: SalesOrder.Status,
  /** When the customer wants it. */
  requestedOn: Schema.OptionFromNullOr(CalendarDate.CalendarDate),
  /** Its lines that are not fulfilled or cancelled. */
  lines: Schema.Array(BookLine),
});

/** An order with lines still to fulfil. */
export type BookEntry = typeof BookEntry.Type;

/** The sales order service's shape. A command given a `version` refuses any other. */
export interface Service {
  /** Drafts an order for the current company, priced as of today. */
  readonly create: (
    input: SalesOrder.CreateInput,
  ) => Effect.Effect<
    SalesOrder.SalesOrder,
    ChangeError,
    Parties.CallContext | Tenancy.CompanyContext
  >;
  /**
   * Drafts the order an accepted quotation becomes, with its lines at the
   * prices it was accepted at. A quotation becomes one order
   * (`sales.quotation-converted`).
   */
  readonly createFromQuotation: (
    quotationId: Quotation.QuotationId,
    input?: SalesOrder.FromQuotationInput,
    version?: number,
  ) => Changed;
  /**
   * Brings in an order that another system had, confirmed already, in the
   * current company and under a number of its own (`formerNumber` keeps the
   * old one). Its prices stand as they were agreed on, and neither credit nor
   * a low price holds it. Only what was not fulfilled there is reserved and
   * shipped here, and only what was not invoiced there is invoiced. Nobody is
   * told of what was, so nothing but `sales.order.carried-over` is recorded.
   * An order that is invoiced by milestones can't be brought in
   * (`sales.milestones-not-carried`).
   */
  readonly carryOver: (
    input: SalesOrder.CarryOverInput,
  ) => Effect.Effect<
    SalesOrder.SalesOrder,
    ChangeError,
    Parties.CallContext | Tenancy.CompanyContext
  >;
  /** The one with this id, archived or not. */
  readonly get: (
    id: SalesOrder.SalesOrderId,
  ) => Effect.Effect<
    SalesOrder.SalesOrder,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
  /** One page of the tenant's that match. */
  readonly find: (
    query: SalesOrder.SalesOrderQuery,
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<SalesOrder.SalesOrder>, FindError, Parties.CallContext>;
  /** One page of the orders still to fulfil that match, each with its open lines. */
  readonly orderBook: (
    query: SalesOrder.SalesOrderQuery,
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<BookEntry>, FindError, Parties.CallContext>;
  /** Changes a draft. What its prices depend on prices it again, as of the day it was priced on. */
  readonly update: (
    id: SalesOrder.SalesOrderId,
    input: SalesOrder.UpdateInput,
    version?: number,
  ) => Changed;
  /** Adds a line to a draft, at the end. */
  readonly addLine: (
    id: SalesOrder.SalesOrderId,
    input: Line.LineInput,
    version?: number,
  ) => Changed;
  /** Changes a line of a draft. */
  readonly updateLine: (
    id: SalesOrder.SalesOrderId,
    lineId: Line.LineId,
    input: Line.LineUpdate,
    version?: number,
  ) => Changed;
  /** Removes a line of a draft. */
  readonly removeLine: (
    id: SalesOrder.SalesOrderId,
    lineId: Line.LineId,
    version?: number,
  ) => Changed;
  /** Prices a draft as of today. Prices set by hand or agreed on in a quotation stay. */
  readonly reprice: (id: SalesOrder.SalesOrderId, version?: number) => Changed;
  /**
   * Confirms a draft, with the customer's details as they are now. It goes on
   * hold when the customer may not owe that much, or a price is lower than
   * staff may give; else `sales.order.confirmed` says what to reserve.
   */
  readonly confirm: (id: SalesOrder.SalesOrderId, version?: number) => Changed;
  /** Puts a confirmed order on hold. */
  readonly placeHold: (id: SalesOrder.SalesOrderId, reason: string, version?: number) => Changed;
  /**
   * Releases a hold, if the `ApprovalGate` agrees (`sales.approval-pending`).
   * An order that nothing holds any more goes on to be fulfilled.
   */
  readonly releaseHold: (
    id: SalesOrder.SalesOrderId,
    holdId: SalesOrder.HoldId,
    version?: number,
  ) => Changed;
  /**
   * Changes a confirmed order, and records what changed. A line goes no lower
   * than what was shipped (`sales.already-fulfilled`) or invoiced
   * (`sales.credit-first`), and the price of one that was invoiced stays
   * (`sales.line-invoiced`). One that comes to more is checked for credit again.
   */
  readonly amend: (
    id: SalesOrder.SalesOrderId,
    input: SalesOrder.AmendInput,
    version?: number,
  ) => Changed;
  /**
   * Cancels some quantities of a confirmed order, or all of what is left of
   * it. What was invoiced is credited first (`sales.credit-first`).
   */
  readonly cancel: (
    id: SalesOrder.SalesOrderId,
    input?: SalesOrder.CancelInput,
    version?: number,
  ) => Changed;
  /** Says that some of an order's services were done. */
  readonly deliver: (
    id: SalesOrder.SalesOrderId,
    lines: ReadonlyArray<SalesOrder.LineQuantity>,
    version?: number,
  ) => Changed;
  /**
   * Records what was done to fulfil an order, for a host whose stock is not
   * kept by events (a provider's subscribers read those). Nothing is refused on
   * hold but reserving and picking.
   */
  readonly recordFulfilment: (
    id: SalesOrder.SalesOrderId,
    movements: ReadonlyArray<SalesOrder.Movement>,
    version?: number,
  ) => Changed;
  /** Closes an order once all of it is fulfilled. */
  readonly close: (id: SalesOrder.SalesOrderId, version?: number) => Changed;
  /** Reopens a closed order. */
  readonly reopen: (id: SalesOrder.SalesOrderId, version?: number) => Changed;
  /** Records how much of an order was paid, as finance says. Nothing here depends on it. */
  readonly recordPayment: (
    id: SalesOrder.SalesOrderId,
    status: SalesOrder.PaymentStatus,
    version?: number,
  ) => Changed;
  /** Archives a draft, or an order that is over: it changes no more until it is restored. */
  readonly archive: (id: SalesOrder.SalesOrderId, version?: number) => Changed;
  /** Restores an archived one. */
  readonly restore: (id: SalesOrder.SalesOrderId, version?: number) => Changed;
}

/**
 * The {@link SalesOrders} service.
 *
 * @example
 * ```ts
 * import * as SalesOrders from "@thomasfosterau/effect-biz/sales/SalesOrders";
 *
 * console.log(SalesOrders.actions.action("confirm")); // "sales-order:confirm"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class SalesOrders extends Context.Service<SalesOrders, Service>()(
  "@effect-biz/sales/SalesOrders/SalesOrders",
) {}

/**
 * What a provider writes of {@link SalesOrders}. It keeps the caller's permission in
 * its signature, as it reads parties and prices in the caller's name.
 */
export type Implementation = Service;

const Quantities = Schema.Array(SalesOrder.LineQuantity);
const Movements = Schema.Array(SalesOrder.Movement);

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    const authorizeQuotation = authorizing(authorizer, Quotations.actions);
    return {
      create: Effect.fn("SalesOrders.create")(function* (raw) {
        const input = yield* validated(SalesOrder.CreateInput, raw);
        yield* authorize("create", "*");
        if (input.discount !== undefined || Documents.setsPrice(input.lines ?? [])) {
          yield* authorize("override-price", "*");
        }
        return yield* provider.create(input);
      }),
      createFromQuotation: Effect.fn("SalesOrders.createFromQuotation")(function* (
        quotationId,
        raw = {},
        version,
      ) {
        const input = yield* validated(SalesOrder.FromQuotationInput, raw);
        yield* authorizeQuotation("read", quotationId);
        yield* authorize("create", "*");
        return yield* provider.createFromQuotation(quotationId, input, version);
      }),
      carryOver: Effect.fn("SalesOrders.carryOver")(function* (raw) {
        const input = yield* validated(SalesOrder.CarryOverInput, raw);
        yield* authorize("carry-over", "*");
        return yield* provider.carryOver(input);
      }),
      get: Effect.fn("SalesOrders.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("SalesOrders.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
      orderBook: Effect.fn("SalesOrders.orderBook")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.orderBook(query, request);
      }),
      update: Effect.fn("SalesOrders.update")(function* (id, raw, version) {
        const input = yield* validated(SalesOrder.UpdateInput, raw);
        yield* authorize("update", id);
        if (input.discount !== undefined) yield* authorize("override-price", id);
        return yield* provider.update(id, input, version);
      }),
      addLine: Effect.fn("SalesOrders.addLine")(function* (id, raw, version) {
        const input = yield* validated(Line.LineInput, raw);
        yield* authorize("update", id);
        if (Documents.setsPrice([input])) yield* authorize("override-price", id);
        return yield* provider.addLine(id, input, version);
      }),
      updateLine: Effect.fn("SalesOrders.updateLine")(function* (id, lineId, raw, version) {
        const input = yield* validated(Line.LineUpdate, raw);
        yield* authorize("update", id);
        if (input.unitPrice !== undefined) yield* authorize("override-price", id);
        return yield* provider.updateLine(id, lineId, input, version);
      }),
      removeLine: Effect.fn("SalesOrders.removeLine")(function* (id, lineId, version) {
        yield* authorize("update", id);
        return yield* provider.removeLine(id, lineId, version);
      }),
      reprice: Effect.fn("SalesOrders.reprice")(function* (id, version) {
        yield* authorize("update", id);
        return yield* provider.reprice(id, version);
      }),
      confirm: Effect.fn("SalesOrders.confirm")(function* (id, version) {
        yield* authorize("confirm", id);
        return yield* provider.confirm(id, version);
      }),
      placeHold: Effect.fn("SalesOrders.placeHold")(function* (id, raw, version) {
        const reason = yield* validated(Line.Text, raw);
        yield* authorize("hold", id);
        return yield* provider.placeHold(id, reason, version);
      }),
      releaseHold: Effect.fn("SalesOrders.releaseHold")(function* (id, holdId, version) {
        yield* authorize("release", id);
        return yield* provider.releaseHold(id, holdId, version);
      }),
      amend: Effect.fn("SalesOrders.amend")(function* (id, raw, version) {
        const input = yield* validated(SalesOrder.AmendInput, raw);
        yield* authorize("amend", id);
        const setsPrice =
          Documents.setsPrice(input.add ?? []) ||
          Array.some(input.lines ?? [], ({ unitPrice }) => unitPrice !== undefined);
        if (setsPrice) yield* authorize("override-price", id);
        return yield* provider.amend(id, input, version);
      }),
      cancel: Effect.fn("SalesOrders.cancel")(function* (id, raw = {}, version) {
        const input = yield* validated(SalesOrder.CancelInput, raw);
        yield* authorize("cancel", id);
        return yield* provider.cancel(id, input, version);
      }),
      deliver: Effect.fn("SalesOrders.deliver")(function* (id, raw, version) {
        const lines = yield* validated(Quantities, raw);
        yield* authorize("fulfil", id);
        return yield* provider.deliver(id, lines, version);
      }),
      recordFulfilment: Effect.fn("SalesOrders.recordFulfilment")(function* (id, raw, version) {
        const movements = yield* validated(Movements, raw);
        yield* authorize("fulfil", id);
        return yield* provider.recordFulfilment(id, movements, version);
      }),
      close: Effect.fn("SalesOrders.close")(function* (id, version) {
        yield* authorize("close", id);
        return yield* provider.close(id, version);
      }),
      reopen: Effect.fn("SalesOrders.reopen")(function* (id, version) {
        yield* authorize("reopen", id);
        return yield* provider.reopen(id, version);
      }),
      recordPayment: Effect.fn("SalesOrders.recordPayment")(function* (id, raw, version) {
        const status = yield* validated(SalesOrder.PaymentStatus, raw);
        yield* authorize("record-payment", id);
        return yield* provider.recordPayment(id, status, version);
      }),
      archive: Effect.fn("SalesOrders.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      restore: Effect.fn("SalesOrders.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
    };
  });
