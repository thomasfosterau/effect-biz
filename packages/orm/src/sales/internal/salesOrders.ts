/** What `SalesOrders` does, over the stores. */

import { profilesAs } from "../../party/internal/reading.js";
import { salesLookUp } from "./lookUp.js";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import type * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as ApprovalGate from "@thomasfosterau/effect-biz/sales/ApprovalGate";
import {
  type Decided,
  documents,
  expecting,
  fieldsOf,
  happened,
  startOf,
  todayAt,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Line from "@thomasfosterau/effect-biz/sales/Line";
import {
  type Document,
  Documents,
  Drafting,
  Orders,
  violation,
} from "@thomasfosterau/effect-biz/sales/ProviderInternal";
import * as SalesOrders from "@thomasfosterau/effect-biz/sales/SalesOrders";
import { creditCheck } from "./credit.js";
import * as Writing from "./orderWriting.js";
import { SalesStores } from "./stores.js";
import * as Quotation from "@thomasfosterau/effect-biz/sales/Quotation";
import * as QuotationEvent from "@thomasfosterau/effect-biz/sales/QuotationEvent";
import * as SalesOrder from "@thomasfosterau/effect-biz/sales/SalesOrder";
import * as SalesOrderEvent from "@thomasfosterau/effect-biz/sales/SalesOrderEvent";

const dependencies = Effect.all(
  {
    orders: Writing.changingOrders,
    writing: Writing.writingOrders,
    creditProblem: creditCheck,
    quotations: SalesStores.from("quotations"),
    profiles: profilesAs(salesLookUp),
    gate: Effect.service(ApprovalGate.ApprovalGate),
    recorder: Effect.service(EventRecorder.EventRecorder),
  },
  { concurrency: 1 },
);

/** A line of an order that another system had, at the price agreed on there. */
const agreedLine = ({
  fulfilled: _,
  invoiced: __,
  ...line
}: SalesOrder.CarriedLine): Line.LineInput => ({
  ...line,
  ...(line.variantId !== undefined && { priceReason: "Agreed on before the order was brought in" }),
});

const bookLineOf = (line: SalesOrder.OrderLine): SalesOrders.BookLine => ({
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

const isOpen = ({ status }: Pick<SalesOrders.BookLine, "status">) =>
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

const providerOf = ({
  orders: { repository, store, companies, unitOfWork, change },
  writing: { drafts, draft, open, orderLines, milestonesOf },
  creditProblem,
  quotations,
  profiles,
  gate,
  recorder,
}: Effect.Success<typeof dependencies>): SalesOrders.Implementation => {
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
    ) => Effect.Effect<Partial<Document>, E, R>,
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
    return yield* drafts.pricing.settle(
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
    create: Effect.fnUntraced(function* (input) {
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
    createFromQuotation: Effect.fnUntraced(function* (quotationId, input = {}, version) {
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
          const profile = yield* profiles.customerOf(companyId, customerId);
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
    carryOver: Effect.fnUntraced(function* ({ lines, formerNumber, orderedOn, ...input }) {
      const id = yield* drafts.generate(SalesOrder.SalesOrderId);
      const companyId = yield* Tenancy.currentCompany;
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const company = yield* companies.get(companyId);
          if (orderedOn > (yield* todayAt(company))) {
            return yield* BizError.invalid(["orderedOn"], "It is still to come");
          }
          const { fields, profile } = yield* drafts.opened(
            company,
            { ...input, lines: Array.map(lines, agreedLine) },
            orderedOn,
          );
          const order = yield* draft(fields, input, profile, {
            id,
            formerNumber: Option.some(formerNumber),
          });
          return yield* store.insert(
            yield* Effect.fromResult(
              Orders.carriedOver(
                order,
                Array.map(lines, ({ fulfilled = Decimal.zero, invoiced = Decimal.zero }) => ({
                  fulfilled,
                  invoiced,
                })),
                {
                  id: yield* drafts.generate(SalesOrder.InvoiceRequestId),
                  requested: yield* Audit.stamp,
                  agreedAt: yield* startOf(company, orderedOn),
                  mode: company.rounding.mode,
                },
              ),
            ),
          );
        }),
      );
    }),
    get: Effect.fnUntraced(function* (id) {
      return yield* repository.get(id);
    }),
    find: Effect.fnUntraced(function* (query, request) {
      yield* drafts.checkConditions(query.extensions);
      return yield* repository.find(query, request);
    }),
    orderBook: Effect.fnUntraced(function* (query, request) {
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
    update: Effect.fnUntraced(function* (id, input, version) {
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
    addLine: Effect.fnUntraced(function* (id, input, version) {
      return yield* edit(store.load(id, version), "add-line", (current, company) =>
        drafts.withLines(company, current, [input]),
      );
    }),
    updateLine: Effect.fnUntraced(function* (id, lineId, input, version) {
      return yield* edit(store.load(id, version), "update-line", (current, company) =>
        drafts.withLine(company, current, lineId, input),
      );
    }),
    removeLine: Effect.fnUntraced(function* (id, lineId, version) {
      return yield* edit(store.load(id, version), "remove-line", (current, company) =>
        drafts.withoutLine(company, current, lineId),
      );
    }),
    reprice: Effect.fnUntraced(function* (id, version) {
      return yield* edit(store.load(id, version), "reprice", (current, company) =>
        Effect.flatMap(todayAt(company), (today) =>
          drafts.priced(company, current, undefined, today),
        ),
      );
    }),
    confirm: Effect.fnUntraced(function* (id, version) {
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
    placeHold: Effect.fnUntraced(function* (id, reason, version) {
      return yield* change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* inState(current, Orders.unfulfilled, "hold");

          return Orders.hold(current, [yield* newHold("manual", Option.some(reason))]);
        }),
      );
    }),
    releaseHold: Effect.fnUntraced(function* (id, holdId, version) {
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
    amend: Effect.fnUntraced(function* (id, input, version) {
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
    cancel: Effect.fnUntraced(function* (id, input = {}, version) {
      const reason = Option.fromUndefinedOr(input.reason);
      const wanted = Option.fromUndefinedOr(input.lines);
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
    deliver: Effect.fnUntraced(function* (id, wanted, version) {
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
    recordFulfilment: Effect.fnUntraced(function* (id, movements, version) {
      return yield* progress(store.load(id, version), "fulfil", () => Effect.succeed(movements));
    }),
    close: Effect.fnUntraced(function* (id, version) {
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
    reopen: Effect.fnUntraced(function* (id, version) {
      return yield* change(store.load(id, version), (current) =>
        Effect.as(
          inState(current, ["closed"], "reopen"),
          decided(current, { closed: Option.none() }, SalesOrderEvent.Reopened),
        ),
      );
    }),
    recordPayment: Effect.fnUntraced(function* (id, status, version) {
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
    archive: setArchived("archive"),
    restore: setArchived("restore"),
  };
};

/** What a provider writes of `SalesOrders`. */
export const salesOrders = Effect.map(dependencies, providerOf);
