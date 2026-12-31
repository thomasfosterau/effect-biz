/**
 * The sales order service: takes orders, confirms them, and changes them
 * until they are fulfilled and closed.
 *
 * Each command validates its input, asks effect-auth's `Authorizer` (one of
 * {@link actions}), and commits its change and its events
 * (`./SalesOrderEvent`) in one unit of work. `./Invoicing` says what of an
 * order may be invoiced.
 *
 * See {@link SalesOrders} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import * as CalendarDate from "../CalendarDate.js";
import type * as Company from "../Company.js";
import type * as DomainEvent from "../DomainEvent.js";
import * as EventRecorder from "../EventRecorder.js";
import * as NumberSequence from "../NumberSequence.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import * as Party from "../party/Party.js";
import * as Profile from "../party/Profile.js";
import * as ProfileRepository from "../party/ProfileRepository.js";
import * as Quantity from "../Quantity.js";
import * as Tenancy from "../Tenancy.js";
import * as UnitOfWork from "../UnitOfWork.js";
import * as ApprovalGate from "./ApprovalGate.js";
import * as Credit from "./internal/credit.js";
import * as Documents from "./internal/documents.js";
import * as Drafting from "./internal/drafting.js";
import type * as Fields from "./internal/fields.js";
import * as Orders from "./internal/orders.js";
import * as Writing from "./internal/orderWriting.js";
import {
  authorizing,
  type Decided,
  documents,
  expecting,
  happened,
  todayAt,
  validated,
} from "../internal/service.js";
import { violation } from "./internal/service.js";
import * as Line from "./Line.js";
import * as Quotation from "./Quotation.js";
import * as QuotationEvent from "./QuotationEvent.js";
import * as QuotationRepository from "./QuotationRepository.js";
import * as Quotations from "./Quotations.js";
import * as SalesOrder from "./SalesOrder.js";
import * as SalesOrderEvent from "./SalesOrderEvent.js";
import type * as SalesOrderRepository from "./SalesOrderRepository.js";
import { fieldsOf } from "../internal/copying.js";

const verbs = [
  "create",
  "read",
  "list",
  "update",
  "override-price",
  "confirm",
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
 * discount by hand asks for `override-price` too.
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
    query: SalesOrderRepository.SalesOrderQuery,
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<SalesOrder.SalesOrder>, FindError, Parties.CallContext>;
  /** One page of the orders still to fulfil that match, each with its open lines. */
  readonly orderBook: (
    query: SalesOrderRepository.SalesOrderQuery,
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
   * kept by events (`./SalesSubscriber` reads those). Nothing is refused on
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

const dependencies = Effect.all(
  {
    orders: Writing.changing,
    writing: Writing.makeWriting,
    creditProblem: Credit.makeCheck,
    quotations: Effect.service(QuotationRepository.QuotationRepository),
    profiles: Effect.service(ProfileRepository.ProfileRepository),
    gate: Effect.service(ApprovalGate.ApprovalGate),
    recorder: Effect.service(EventRecorder.EventRecorder),
    authorizer: Effect.service(Auth.Authorizer.Authorizer),
  },
  { concurrency: 1 },
);

const Quantities = Schema.Array(SalesOrder.LineQuantity);
const Movements = Schema.Array(SalesOrder.Movement);

const bookLineOf = (line: SalesOrder.OrderLine): BookLine => ({
  lineId: line.id,
  description: line.description,
  sku: line.sku,
  status: SalesOrder.lineStatusOf(line),
  unit: line.quantity.unit,
  ordered: line.quantity.amount,
  reserved: SalesOrder.progressOf(line, "reserved"),
  picked: SalesOrder.progressOf(line, "picked"),
  shipped: SalesOrder.progressOf(line, "shipped"),
  delivered: SalesOrder.progressOf(line, "delivered"),
});

const isOpen = ({ status }: Pick<BookLine, "status">) =>
  status === "open" || status === "in-fulfilment";

const inState = (
  order: SalesOrder.SalesOrder,
  allowed: ReadonlyArray<SalesOrder.Status>,
  command: string,
) => expecting(SalesOrder.ENTITY, order, allowed, command);

const isHeldFor = ({ holds }: SalesOrder.SalesOrder, kind: SalesOrder.HoldKind) =>
  Array.some(holds, (each) => each.kind === kind && Option.isNone(each.released));

const checkUninvoiced = (order: SalesOrder.SalesOrder, input: SalesOrder.AmendInput) => {
  const invoiced = Array.findFirst(
    input.lines ?? [],
    ({ lineId, unitPrice }) => unitPrice !== undefined && Orders.isInvoiced(order, lineId),
  );
  return Option.match(invoiced, {
    onNone: () => Effect.void,
    onSome: ({ lineId }) =>
      Effect.fail(
        violation("line-invoiced", "The price of a line that is invoiced stays", { lineId }),
      ),
  });
};

const serviceOf = ({
  orders: { repository, store, companies, unitOfWork, change },
  writing: { drafts, open, orderLines, milestonesOf },
  creditProblem,
  quotations,
  profiles,
  gate,
  recorder,
  authorizer,
}: Effect.Success<typeof dependencies>): Service => {
  const authorize = authorizing(authorizer, actions);
  const authorizeQuotation = authorizing(authorizer, Quotations.actions);
  const quotationStore = documents(Quotation.ENTITY, quotations, recorder);
  const named = SalesOrderEvent.payloadOf;

  const decided = (
    order: SalesOrder.SalesOrder,
    changes: Partial<SalesOrder.SalesOrder>,
    event: DomainEvent.DomainEvent<string, ReturnType<typeof named>, unknown>,
  ) => Orders.decided(order, changes, (next) => [happened(event, named(next))]);

  /** Changes a draft: its lines, once priced, say anew what is to be done for them. */
  const edit = <E, R>(
    load: ReturnType<typeof store.load>,
    command: string,
    changesOf: (
      current: ReturnType<typeof Writing.asDocument<SalesOrder.SalesOrder>>,
      company: Company.Company,
    ) => Effect.Effect<Partial<Fields.Document>, E, R>,
    others: Partial<SalesOrder.SalesOrder> = {},
  ) =>
    change(load, (current, company) =>
      Effect.gen(function* () {
        yield* inState(current, ["draft"], command);
        const { lines, ...rest } = yield* changesOf(Writing.asDocument(current), company);

        return decided(
          current,
          { ...rest, ...others, ...(lines !== undefined && { lines: yield* orderLines(lines) }) },
          SalesOrderEvent.Updated,
        );
      }),
    );

  const newHold = Effect.fnUntraced(function* (
    kind: SalesOrder.HoldKind,
    reason: Option.Option<string>,
  ) {
    return {
      id: yield* drafts.generate(SalesOrder.HoldId),
      kind,
      reason,
      placed: yield* Audit.stamp,
      released: Option.none(),
    } satisfies SalesOrder.Hold;
  });

  /** The holds an order is to have that it does not: for its prices, and for credit if asked. */
  const holdsFor = Effect.fnUntraced(function* (
    order: SalesOrder.SalesOrder,
    company: Company.Company,
    checksCredit: boolean,
  ) {
    const pricing =
      Line.needsApproval(order.lines) && !isHeldFor(order, "pricing")
        ? [yield* newHold("pricing", Option.some("A price is lower than staff may give"))]
        : [];
    const problem =
      checksCredit && !isHeldFor(order, "credit")
        ? yield* creditProblem(order, company)
        : Option.none<string>();

    return Option.isSome(problem) ? [...pricing, yield* newHold("credit", problem)] : pricing;
  });

  /** An order's lines and totals with other amounts, and the tax those come to. */
  const settle = Effect.fnUntraced(function* (
    order: SalesOrder.SalesOrder,
    company: Company.Company,
    lines: ReadonlyArray<Line.Line>,
  ) {
    return yield* drafts.drafting.settle(
      company,
      {
        ...fieldsOf(order),
        isTaxInclusive: Option.some(order.isTaxInclusive),
        shipTo: order.shipTo.address,
      },
      order.isTaxInclusive,
      lines,
      Option.some(order.totals.exchangeRate),
    );
  });

  /** What an amendment makes of an order's lines. */
  const amendedLines = Effect.fnUntraced(function* (
    order: SalesOrder.SalesOrder,
    company: Company.Company,
    input: SalesOrder.AmendInput,
  ) {
    const updates = input.lines ?? [];
    yield* checkUninvoiced(order, input);
    yield* Effect.forEach(updates, ({ lineId }) => Documents.lineOf(order, lineId), {
      concurrency: 1,
      discard: true,
    });
    const stamp = yield* Audit.stamp;
    const kept = yield* Effect.forEach(
      Writing.asDocument(order).lines,
      (line) =>
        Option.match(
          Array.findFirst(updates, ({ lineId }) => lineId === line.id),
          {
            onNone: () => Effect.succeed(Drafting.agreedOf(line)),
            onSome: ({ lineId: _, ...update }) =>
              Effect.map(Effect.fromResult(Drafting.changedOf(line, update, stamp)), (changed) =>
                update.unitPrice === undefined ? { ...changed, fixed: Option.some(line) } : changed,
              ),
          },
        ),
      { concurrency: 1 },
    );
    const added = yield* drafts.wantedOf(input.add ?? []);
    // What was taken off the whole order was for the lines it had.
    const drafted = yield* drafts.priced(
      company,
      { ...fieldsOf(Writing.asDocument(order)), discount: Option.none() },
      [...kept, ...added],
    );
    const isNew = ({ id }: Line.Line) => Array.some(added, (each) => each.id === id);
    const lines = [
      ...Orders.merged(order.lines, drafted.lines),
      ...(yield* orderLines(Array.filter(drafted.lines, isNew))),
    ];
    yield* Effect.fromResult(Orders.checkFloors(order, lines));

    return { lines, totals: drafted.totals };
  });

  const setArchived = (verb: "archive" | "restore") =>
    Effect.fnUntraced(function* (id: SalesOrder.SalesOrderId, version?: number) {
      yield* authorize(verb, id);
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const current = yield* store.load(id, version);
          yield* inState(current, ["draft", "closed", "cancelled"], verb);
          const stored = yield* repository[verb](id, current.audit.version);
          const event = verb === "archive" ? SalesOrderEvent.Archived : SalesOrderEvent.Restored;
          yield* store
            .record(stored, [happened(event, named(stored))])
            .pipe(Tenancy.withCompany(stored.companyId));

          return stored;
        }),
      );
    });

  const progress = (
    load: ReturnType<typeof store.load>,
    command: string,
    movementsOf: (
      order: SalesOrder.SalesOrder,
    ) => Effect.Effect<
      ReadonlyArray<SalesOrder.Movement>,
      BizError.NotFound | BizError.ValidationError
    >,
  ) =>
    change(load, (current) =>
      Effect.gen(function* () {
        yield* inState(current, [...Orders.active, "closed"], command);
        const movements = yield* movementsOf(current);
        const isStarting = Array.some(
          movements,
          ({ kind }) => kind === "reserved" || kind === "picked",
        );
        if (SalesOrder.isHeld(current) && (isStarting || command === "deliver")) {
          return yield* violation("on-hold", "Release what holds the order first");
        }
        return yield* Effect.fromResult(Orders.progressed(current, movements));
      }),
    );

  return {
    create: Effect.fn("SalesOrders.create")(function* (raw) {
      const input = yield* validated(SalesOrder.CreateInput, raw);
      yield* authorize("create", "*");
      if (input.discount !== undefined || Documents.setsPrice(input.lines ?? [])) {
        yield* authorize("override-price", "*");
      }
      const id = yield* drafts.generate(SalesOrder.SalesOrderId);
      const companyId = yield* Tenancy.currentCompany;
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const company = yield* companies.get(companyId);
          const { fields, profile } = yield* drafts.opened(company, input, yield* todayAt(company));
          return yield* open(fields, input, profile, { id });
        }),
      );
    }),
    createFromQuotation: Effect.fn("SalesOrders.createFromQuotation")(function* (
      quotationId,
      raw = {},
      version,
    ) {
      const input = yield* validated(SalesOrder.FromQuotationInput, raw);
      yield* authorizeQuotation("read", quotationId);
      yield* authorize("create", "*");
      const id = yield* drafts.generate(SalesOrder.SalesOrderId);
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const quotation = yield* quotationStore.load(quotationId, version);
          yield* expecting(Quotation.ENTITY, quotation, ["accepted"], "convert");
          if (Option.isSome(quotation.orderId)) {
            return yield* violation("quotation-converted", "It is an order already", {
              orderId: quotation.orderId.value,
            });
          }
          const { companyId, customerId } = quotation;
          const profile = yield* profiles.customers
            .get(Profile.profileIdOf(companyId, customerId))
            .pipe(
              Effect.asSome,
              Effect.catchTag("NotFound", () => Effect.succeedNone),
            );
          const next = new Quotation.Quotation({
            ...fieldsOf(quotation),
            orderId: Option.some(id),
          });
          return yield* Effect.gen(function* () {
            const order = yield* open(
              {
                ...fieldsOf(quotation),
                // The order's own extensions are another entity's.
                extensions: {},
                // It is in the lines, and is not taken off those added later.
                discount: Option.none(),
                lines: Array.map(
                  quotation.lines,
                  (line) => new Line.Line({ ...fieldsOf(line), isFixed: true }),
                ),
              },
              input,
              profile,
              { id, quotationId: Option.some(quotationId) },
            );
            yield* quotationStore.save(quotation, {
              next,
              events: [
                happened(QuotationEvent.Converted, {
                  ...QuotationEvent.payloadOf(next),
                  orderId: id,
                }),
              ],
            });

            return order;
          }).pipe(Tenancy.withCompany(companyId));
        }),
      );
    }),
    get: Effect.fn("SalesOrders.get")(function* (id) {
      yield* authorize("read", id);
      return yield* repository.get(id);
    }),
    find: Effect.fn("SalesOrders.find")(function* (query, request) {
      yield* authorize("list", "*");
      yield* drafts.checkConditions(query.extensions);
      return yield* repository.find(query, request);
    }),
    orderBook: Effect.fn("SalesOrders.orderBook")(function* (query, request) {
      yield* authorize("list", "*");
      yield* drafts.checkConditions(query.extensions);
      const wanted = query.in?.status ?? Orders.unfulfilled;
      const { items, nextCursor } = yield* repository.find(
        {
          ...query,
          in: {
            ...query.in,
            status: Array.filter(wanted, (status) => Array.contains(Orders.unfulfilled, status)),
          },
        },
        request,
      );

      return {
        items: Array.map(items, ({ id, number, customerId, status, requestedOn, lines }) => ({
          orderId: id,
          number,
          customerId,
          status,
          requestedOn,
          lines: Array.filter(Array.map(lines, bookLineOf), isOpen),
        })),
        nextCursor,
      };
    }),
    update: Effect.fn("SalesOrders.update")(function* (id, raw, version) {
      const input = yield* validated(SalesOrder.UpdateInput, raw);
      yield* authorize("update", id);
      if (input.discount !== undefined) yield* authorize("override-price", id);
      const {
        customerReference,
        requestedOn,
        warehouseId,
        shippingMethod,
        shouldShipComplete,
        invoicing,
        milestones,
        ...header
      } = input;
      const others = {
        ...(customerReference !== undefined && { customerReference }),
        ...(requestedOn !== undefined && { requestedOn }),
        ...(warehouseId !== undefined && { warehouseId }),
        ...(shippingMethod !== undefined && { shippingMethod }),
        ...(shouldShipComplete !== undefined && { shouldShipComplete }),
        ...(invoicing !== undefined && { invoicing }),
        ...(milestones !== undefined && { milestones: yield* milestonesOf(milestones) }),
      };
      return yield* edit(
        store.load(id, version),
        "update",
        (current, company) => drafts.updated(company, current, header),
        others,
      );
    }),
    addLine: Effect.fn("SalesOrders.addLine")(function* (id, raw, version) {
      const input = yield* validated(Line.LineInput, raw);
      yield* authorize("update", id);
      if (Documents.setsPrice([input])) yield* authorize("override-price", id);
      return yield* edit(store.load(id, version), "add-line", (current, company) =>
        drafts.withLines(company, current, [input]),
      );
    }),
    updateLine: Effect.fn("SalesOrders.updateLine")(function* (id, lineId, raw, version) {
      const input = yield* validated(Line.LineUpdate, raw);
      yield* authorize("update", id);
      if (input.unitPrice !== undefined) yield* authorize("override-price", id);
      return yield* edit(store.load(id, version), "update-line", (current, company) =>
        drafts.withLine(company, current, lineId, input),
      );
    }),
    removeLine: Effect.fn("SalesOrders.removeLine")(function* (id, lineId, version) {
      yield* authorize("update", id);
      return yield* edit(store.load(id, version), "remove-line", (current, company) =>
        drafts.withoutLine(company, current, lineId),
      );
    }),
    reprice: Effect.fn("SalesOrders.reprice")(function* (id, version) {
      yield* authorize("update", id);
      return yield* edit(store.load(id, version), "reprice", (current, company) =>
        Effect.flatMap(todayAt(company), (today) =>
          drafts.priced(company, current, undefined, today),
        ),
      );
    }),
    confirm: Effect.fn("SalesOrders.confirm")(function* (id, version) {
      yield* authorize("confirm", id);
      return yield* change(store.load(id, version), (stored, company) =>
        Effect.gen(function* () {
          yield* inState(stored, ["draft"], "confirm");
          const current = new SalesOrder.SalesOrder({
            ...fieldsOf(stored),
            ...(yield* drafts.snapshots(company, {
              billToId: stored.billTo.partyId,
              shipToId: stored.shipTo.partyId,
            })),
          });
          const holds = yield* holdsFor(current, company, true);
          return yield* Effect.fromResult(Orders.confirm(current, yield* Audit.stamp, holds));
        }),
      );
    }),
    placeHold: Effect.fn("SalesOrders.placeHold")(function* (id, raw, version) {
      const reason = yield* validated(Line.Text, raw);
      yield* authorize("hold", id);
      return yield* change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* inState(current, Orders.unfulfilled, "hold");

          return Orders.hold(current, [yield* newHold("manual", Option.some(reason))]);
        }),
      );
    }),
    releaseHold: Effect.fn("SalesOrders.releaseHold")(function* (id, holdId, version) {
      yield* authorize("release", id);
      const asked = yield* store.load(id, version);
      yield* inState(asked, ["on-hold"], "release-hold");
      const answer = yield* gate.check({
        step: "release-hold",
        entity: SalesOrder.ENTITY,
        id,
        version: asked.audit.version,
        companyId: asked.companyId,
        amount: asked.totals.payable,
      });
      if (answer === "pending") {
        return yield* violation("approval-pending", "Releasing it waits for approval");
      }
      // What was approved is what is released.
      return yield* change(store.load(id, asked.audit.version), (current) =>
        Effect.flatMap(Audit.stamp, (stamp) =>
          Effect.fromResult(Orders.release(current, holdId, stamp)),
        ),
      );
    }),
    amend: Effect.fn("SalesOrders.amend")(function* (id, raw, version) {
      const input = yield* validated(SalesOrder.AmendInput, raw);
      yield* authorize("amend", id);
      const setsPrice =
        Documents.setsPrice(input.add ?? []) ||
        Array.some(input.lines ?? [], ({ unitPrice }) => unitPrice !== undefined);
      if (setsPrice) yield* authorize("override-price", id);
      const { reason, lines, add, ...header } = input;
      return yield* change(store.load(id, version), (current, company) =>
        Effect.gen(function* () {
          yield* inState(current, Orders.active, "amend");
          const changes = {
            ...header,
            ...((lines !== undefined || add !== undefined) &&
              (yield* amendedLines(current, company, input))),
          };

          const next = Orders.settled(current, changes);
          const isDearer = BigDecimal.isGreaterThan(
            next.totals.basePayable.amount,
            current.totals.basePayable.amount,
          );
          return Orders.amended(current, changes, {
            made: yield* Audit.stamp,
            reason: Option.fromUndefinedOr(reason),
            holds: yield* holdsFor(next, company, isDearer),
          });
        }),
      );
    }),
    cancel: Effect.fn("SalesOrders.cancel")(function* (id, raw = {}, version) {
      const input = yield* validated(SalesOrder.CancelInput, raw);
      const reason = Option.fromUndefinedOr(input.reason);
      const wanted = Option.fromUndefinedOr(input.lines);
      yield* authorize("cancel", id);
      return yield* change(store.load(id, version), (current, company) =>
        Effect.gen(function* () {
          yield* inState(current, Orders.active, "cancel");
          const quantities = yield* Effect.fromResult(Orders.cancellable(current, wanted));
          const settled = yield* settle(
            current,
            company,
            Orders.reduced(current, quantities, company.rounding.mode),
          );
          const lines = Orders.merged(current.lines, settled.lines, true);
          yield* Effect.fromResult(Orders.checkFloors(current, lines));

          return Orders.cancelled(
            current,
            { lines, totals: settled.totals },
            yield* Audit.stamp,
            reason,
          );
        }),
      );
    }),
    deliver: Effect.fn("SalesOrders.deliver")(function* (id, raw, version) {
      const wanted = yield* validated(Quantities, raw);
      yield* authorize("fulfil", id);
      return yield* progress(store.load(id, version), "deliver", (order) =>
        Effect.forEach(
          wanted,
          ({ lineId, quantity }) =>
            Effect.flatMap(Documents.lineOf(order, lineId), (line) =>
              Effect.fromResult(Orders.serviceMovement(line, quantity)),
            ),
          { concurrency: 1 },
        ),
      );
    }),
    recordFulfilment: Effect.fn("SalesOrders.recordFulfilment")(function* (id, raw, version) {
      const movements = yield* validated(Movements, raw);
      yield* authorize("fulfil", id);
      return yield* progress(store.load(id, version), "fulfil", () => Effect.succeed(movements));
    }),
    close: Effect.fn("SalesOrders.close")(function* (id, version) {
      yield* authorize("close", id);
      return yield* change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* inState(current, ["fulfilled"], "close");
          const stamp = yield* Audit.stamp;

          return decided(
            current,
            { closed: Option.some({ ...stamp, reason: Option.none() }) },
            SalesOrderEvent.Closed,
          );
        }),
      );
    }),
    reopen: Effect.fn("SalesOrders.reopen")(function* (id, version) {
      yield* authorize("reopen", id);
      return yield* change(store.load(id, version), (current) =>
        Effect.as(
          inState(current, ["closed"], "reopen"),
          decided(current, { closed: Option.none() }, SalesOrderEvent.Reopened),
        ),
      );
    }),
    recordPayment: Effect.fn("SalesOrders.recordPayment")(function* (id, raw, version) {
      const status = yield* validated(SalesOrder.PaymentStatus, raw);
      yield* authorize("record-payment", id);
      return yield* change(
        store.load(id, version),
        (current): Effect.Effect<Decided<SalesOrder.SalesOrder>, BizError.InvalidTransition> =>
          Effect.as(
            inState(current, [...Orders.active, "closed", "cancelled"], "record-payment"),
            Orders.decided(current, { paymentStatus: Option.some(status) }, (next) => [
              happened(SalesOrderEvent.PaymentRecorded, { ...named(next), status }),
            ]),
          ),
      );
    }),
    archive: Effect.fn("SalesOrders.archive")(setArchived("archive")),
    restore: Effect.fn("SalesOrders.restore")(setArchived("restore")),
  };
};

/** The {@link SalesOrders} service's layer. */
export const layer: Layer.Layer<
  SalesOrders,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(SalesOrders, Effect.map(dependencies, serviceOf));
