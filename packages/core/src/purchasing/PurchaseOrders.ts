/**
 * The purchase orders service: drafts orders, has them approved, sends them
 * to suppliers and changes them after.
 *
 * Who approves an order is the company's approval policy for `PurchaseOrder`,
 * by its total, its department and cost centre, and the categories of what it
 * buys. `./PurchasingSubscriber` takes the decision back to the order. What
 * arrives and what is billed goes through `./Receiving`.
 *
 * See {@link PurchaseOrders} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Arr from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Eq from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Audit from "../Audit.js";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import type * as Company from "../Company.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import * as Tenancy from "../Tenancy.js";
import * as UnitOfWork from "../UnitOfWork.js";
import * as Orders from "./internal/orders.js";
import * as Requisitions from "./internal/requisitions.js";
import { authorizing, type Decided, expecting, happened, validated } from "../internal/service.js";
import { violation } from "./internal/service.js";
import { approving } from "../workflow/internal/asking.js";
import * as Writing from "./internal/writing.js";
import type * as Party from "../party/Party.js";
import * as PurchaseOrder from "./PurchaseOrder.js";
import * as PurchaseOrderEvent from "./PurchaseOrderEvent.js";
import type * as PurchaseOrderRepository from "./PurchaseOrderRepository.js";
import * as PurchaseRequisition from "./PurchaseRequisition.js";
import * as PurchaseRequisitions from "./PurchaseRequisitions.js";

const verbs = [
  "create",
  "read",
  "list",
  "update",
  "submit",
  "send",
  "amend",
  "cancel",
  "close",
  "reopen",
  "archive",
  "restore",
] as const;

/** What a caller may do with purchase orders. */
export type Verb = (typeof verbs)[number];

/**
 * The actions this service authorises, on `PurchaseOrder::"<id>"` or
 * `PurchaseOrder::"*"`, for the host's `AuthorizationModel`.
 */
export const actions: Authorization.Catalogue<"purchase-order", Verb> = Authorization.catalogue({
  resource: "purchase-order",
  entityType: PurchaseOrder.ENTITY,
  verbs,
});

/** What a command on something stored may fail with. */
export type ChangeError = PurchaseRequisitions.ChangeError;

type Id = PurchaseOrder.PurchaseOrderId;

type Changed = Effect.Effect<PurchaseOrder.PurchaseOrder, ChangeError, Parties.CallContext>;

/** The purchase orders service's shape. A command given a `version` refuses any other. */
export interface Service {
  /** Drafts an order of the current company's, in the supplier's currency unless given. */
  readonly create: (
    input: PurchaseOrder.CreateInput,
  ) => Effect.Effect<
    PurchaseOrder.PurchaseOrder,
    ChangeError,
    Parties.CallContext | Tenancy.CompanyContext
  >;
  /**
   * Drafts orders for lines of an approved requisition: one for each supplier
   * and destination. A price comes from the supplier's terms, or else the
   * requisition's estimate.
   *
   * Each order commits by itself. When one fails, those before it stay, and
   * calling again orders the lines that are left.
   */
  readonly createFromRequisition: (
    id: PurchaseRequisition.PurchaseRequisitionId,
    input?: PurchaseOrder.FromRequisitionInput,
  ) => Effect.Effect<ReadonlyArray<PurchaseOrder.PurchaseOrder>, ChangeError, Parties.CallContext>;
  /** The one with this id. */
  readonly get: (
    id: Id,
  ) => Effect.Effect<
    PurchaseOrder.PurchaseOrder,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
  /** One page of the tenant's that match. */
  readonly find: (
    query: PurchaseOrderRepository.PurchaseOrderQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<PurchaseOrder.PurchaseOrder>,
    PurchaseRequisitions.FindError,
    Parties.CallContext
  >;
  /** Changes what a draft says besides its lines. */
  readonly update: (id: Id, input: PurchaseOrder.UpdateInput, version?: number) => Changed;
  /** Adds a line to a draft. */
  readonly addLine: (id: Id, input: PurchaseOrder.LineInput, version?: number) => Changed;
  /** Changes a line of a draft. */
  readonly updateLine: (
    id: Id,
    lineId: PurchaseOrder.LineId,
    input: PurchaseOrder.LineUpdate,
    version?: number,
  ) => Changed;
  /** Removes a line of a draft; what it was bought for on a requisition may be ordered again. */
  readonly removeLine: (id: Id, lineId: PurchaseOrder.LineId, version?: number) => Changed;
  /**
   * Submits a draft for approval. It takes `approval-request:request` too, and
   * is approved at once when the company's policy asks for nobody.
   */
  readonly submit: (id: Id, comment?: string, version?: number) => Changed;
  /**
   * Makes an order that was not sent a draft again, or drops an amendment that
   * waits for approval; what was asked for is withdrawn.
   */
  readonly revise: (id: Id, version?: number) => Changed;
  /**
   * Says that an approved order goes to the supplier, with their details as
   * they are now. The host sends it on `purchasing.order.sent`.
   */
  readonly send: (id: Id, version?: number) => Changed;
  /**
   * Changes an order that was sent, and records what changed. A line goes no
   * lower than what arrived (`purchasing.already-received`). One that comes to
   * more than was approved waits, as the order's `proposal`, until that is.
   */
  readonly amend: (id: Id, input: PurchaseOrder.AmendInput, version?: number) => Changed;
  /**
   * Cancels an order that was not sent, or whatever has not arrived of one
   * that was. What was not bought of a requisition may be ordered again once
   * its line is cancelled whole.
   */
  readonly cancel: (id: Id, input?: PurchaseOrder.CancelInput, version?: number) => Changed;
  /** Closes an order that all of is received: cancel the rest of one that is not first. */
  readonly close: (id: Id, version?: number) => Changed;
  /** Reopens a closed order. */
  readonly reopen: (id: Id, version?: number) => Changed;
  /** Archives an order that is over: it changes no more until it is restored. */
  readonly archive: (id: Id, version?: number) => Changed;
  /** Restores an archived one. */
  readonly restore: (id: Id, version?: number) => Changed;
}

/**
 * The {@link PurchaseOrders} service.
 *
 * @example
 * ```ts
 * import * as PurchaseOrders from "@thomasfosterau/effect-biz/purchasing/PurchaseOrders";
 *
 * console.log(PurchaseOrders.actions.action("send")); // "purchase-order:send"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class PurchaseOrders extends Context.Service<PurchaseOrders, Service>()(
  "@effect-biz/purchasing/PurchaseOrders/PurchaseOrders",
) {}

const dependencies = Effect.all(
  {
    changing: Writing.changing,
    writing: Writing.makeWriting,
    approvals: approving,
    authorizer: Effect.service(Auth.Authorizer.Authorizer),
  },
  { concurrency: 1 },
);

const inState = (
  order: PurchaseOrder.PurchaseOrder,
  allowed: ReadonlyArray<PurchaseOrder.Status>,
  command: string,
) => expecting(PurchaseOrder.ENTITY, order, allowed, command);

/** Refuses a command while an amendment waits for approval. */
const checkSettled = ({ proposal }: PurchaseOrder.PurchaseOrder) =>
  Option.isNone(proposal)
    ? Effect.void
    : Effect.fail(violation("amendment-pending", "An amendment to it waits for approval"));

/** Lines of a requisition that one order may be for. */
interface Group {
  readonly supplierId: Party.PartyId;
  readonly deliverTo: PurchaseRequisition.RequisitionLine["deliverTo"];
  readonly lineIds: ReadonlyArray<PurchaseRequisition.LineId>;
}

type Place = Pick<Group, "supplierId" | "deliverTo">;

const isTogether = (left: Place, right: Place) =>
  left.supplierId === right.supplierId && Eq.equals(left.deliverTo, right.deliverTo);

const grouped = (
  { deliverTo: usual, id: requisitionId }: PurchaseRequisition.PurchaseRequisition,
  lines: ReadonlyArray<PurchaseRequisition.RequisitionLine>,
  given: Option.Option<Party.PartyId>,
): Result.Result<ReadonlyArray<Group>, BizError.BusinessRuleViolation> =>
  Result.map(
    Result.all(
      Arr.map(lines, (line) =>
        Result.map(
          Result.fromOption(
            Option.orElse(given, () => line.supplierId),
            () =>
              violation("no-supplier", "Say who to buy it of", { requisitionId, lineId: line.id }),
          ),
          (supplierId) => ({
            supplierId,
            deliverTo: Option.orElse(line.deliverTo, () => usual),
            lineId: line.id,
          }),
        ),
      ),
    ),
    (each) =>
      Arr.map(Arr.dedupeWith(each, isTogether), ({ supplierId, deliverTo }): Group => ({
        supplierId,
        deliverTo,
        lineIds: Arr.map(
          Arr.filter(each, (other) => isTogether(other, { supplierId, deliverTo })),
          ({ lineId }) => lineId,
        ),
      })),
  );

const serviceOf = ({
  changing: {
    orders: repository,
    orderStore: store,
    requisitionStore,
    companies,
    unitOfWork,
    link,
    changeOrder: change,
  },
  writing: { drafting, open, snapshots, registry },
  approvals,
  authorizer,
}: Effect.Success<typeof dependencies>): Service => {
  const authorize = authorizing(authorizer, actions);
  const authorizeRequisition = authorizing(authorizer, PurchaseRequisitions.actions);

  const edit = <E, R>(
    load: ReturnType<typeof store.load>,
    command: string,
    changesOf: (
      current: PurchaseOrder.PurchaseOrder,
      company: Company.Company,
    ) => Effect.Effect<Partial<PurchaseOrder.PurchaseOrder>, E, R>,
  ) =>
    change(load, (current, company) =>
      Effect.gen(function* () {
        yield* inState(current, ["draft"], command);
        const changes = yield* changesOf(current, company);
        return Orders.named(current, changes, PurchaseOrderEvent.Updated);
      }),
    );

  const linesFor = Effect.fnUntraced(function* (
    company: Company.Company,
    order: PurchaseOrder.PurchaseOrder,
    wanted: ReadonlyArray<PurchaseOrder.LineInput>,
  ) {
    const supplier = yield* drafting.supplierOf(company, order.supplierId);
    return yield* drafting.linesOf(company, supplier, order, wanted);
  });

  /** What an approval policy's rules may ask of an order. */
  const attributesOf = Effect.fnUntraced(function* (order: PurchaseOrder.PurchaseOrder) {
    const variantIds = Arr.flatMap(order.lines, ({ variantId }) => Option.toArray(variantId));
    const { productOf } = yield* drafting.catalogueOf(variantIds);
    const categories = Arr.flatMap(variantIds, (id) =>
      Option.toArray(
        Option.flatMap(Result.getSuccess(productOf(id)), ({ categoryId }) => categoryId),
      ),
    );
    return {
      amount: order.totals.total,
      ...Writing.chargedTo(order),
      categories: Arr.dedupe(categories),
    };
  });

  /** Refuses an order that no supplier could fill. */
  const checkComplete = Effect.fnUntraced(function* (
    { lines, supplierId, deliverTo, totals: { total } }: PurchaseOrder.PurchaseOrder,
    company: Company.Company,
  ) {
    if (!Arr.isReadonlyArrayNonEmpty(lines)) {
      return yield* violation("no-lines", "There is nothing on it");
    }
    if (Option.isNone(deliverTo) && Arr.some(lines, ({ kind }) => kind !== "direct")) {
      return yield* violation("no-destination", "Say where the goods go");
    }
    const { profile } = yield* drafting.supplierOf(company, supplierId);
    const least = Option.filter(
      Option.flatMap(profile, ({ minimumOrder }) => minimumOrder),
      ({ currency, amount }) =>
        currency === total.currency && BigDecimal.isLessThan(total.amount, amount),
    );
    return yield* Option.match(least, {
      onNone: () => Effect.void,
      onSome: ({ amount, currency }) =>
        Effect.fail(
          violation("below-minimum-order", "The supplier takes no order that small", {
            minimum: BigDecimal.format(amount),
            currency,
          }),
        ),
    });
  });

  /** Lets go of what is not to be bought any more, so that it may be ordered again. */
  const release = (lines: ReadonlyArray<PurchaseOrder.OrderLine>) =>
    link(Writing.linksOf(lines), { orderId: Option.none(), rfqId: Option.none() });

  const setArchived = (verb: "archive" | "restore") =>
    Effect.fnUntraced(function* (id: Id, version?: number) {
      yield* authorize(verb, id);
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const current = yield* store.load(id, version);
          yield* inState(current, ["closed", "cancelled"], verb);
          const stored = yield* repository[verb](id, current.audit.version);
          const event =
            verb === "archive" ? PurchaseOrderEvent.Archived : PurchaseOrderEvent.Restored;
          yield* store
            .record(stored, [happened(event, PurchaseOrderEvent.payloadOf(stored))])
            .pipe(Tenancy.withCompany(stored.companyId));
          return stored;
        }),
      );
    });

  return {
    create: Effect.fn("PurchaseOrders.create")(function* (raw) {
      const { supplierId, lines = [], ...input } = yield* validated(PurchaseOrder.CreateInput, raw);
      yield* authorize("create", "*");
      const id = yield* drafting.generate(PurchaseOrder.PurchaseOrderId);
      const companyId = yield* Tenancy.currentCompany;
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.flatMap(companies.get(companyId), (company) =>
          open(company, id, { supplierId, input, wanted: lines }),
        ),
      );
    }),
    createFromRequisition: Effect.fn("PurchaseOrders.createFromRequisition")(function* (
      requisitionId,
      raw = {},
    ) {
      const input = yield* validated(PurchaseOrder.FromRequisitionInput, raw);
      yield* authorizeRequisition("read", requisitionId);
      yield* authorize("create", "*");
      const load = Effect.tap(requisitionStore.load(requisitionId), (each) =>
        expecting(PurchaseRequisition.ENTITY, each, ["approved"], "order"),
      );
      const asked = yield* load;
      const groups = yield* Effect.fromResult(
        grouped(
          asked,
          yield* Requisitions.looseLines(asked, input.lineIds),
          Option.fromUndefinedOr(input.supplierId),
        ),
      );
      // One transaction for each: a company's numbers are taken one at a time.
      return yield* Effect.forEach(
        groups,
        Effect.fnUntraced(function* ({ supplierId, deliverTo, lineIds }) {
          const id = yield* drafting.generate(PurchaseOrder.PurchaseOrderId);
          return yield* UnitOfWork.within(
            unitOfWork,
            Effect.gen(function* () {
              const requisition = yield* load;
              const lines = yield* Requisitions.looseLines(requisition, lineIds);
              const company = yield* companies.get(requisition.companyId);
              return yield* open(company, id, {
                supplierId,
                input: {
                  ...Writing.chargedTo(requisition),
                  ...(Option.isSome(deliverTo) && { deliverTo: deliverTo.value }),
                },
                wanted: Arr.map(lines, (line) => Requisitions.wantedOf(requisition, line)),
              }).pipe(Tenancy.withCompany(company.id));
            }),
          );
        }),
        { concurrency: 1 },
      );
    }),
    get: Effect.fn("PurchaseOrders.get")(function* (id) {
      yield* authorize("read", id);
      return yield* repository.get(id);
    }),
    find: Effect.fn("PurchaseOrders.find")(function* (query, request) {
      yield* authorize("list", "*");
      yield* registry.checkConditions(PurchaseOrder.ENTITY, query.extensions);
      return yield* repository.find(query, request);
    }),
    update: Effect.fn("PurchaseOrders.update")(function* (id, raw, version) {
      const { deliverTo, extensions, ...header } = yield* validated(PurchaseOrder.UpdateInput, raw);
      yield* authorize("update", id);
      return yield* edit(store.load(id, version), "update", (current, company) =>
        Effect.gen(function* () {
          const given = yield* registry.validate(PurchaseOrder.ENTITY, extensions ?? {});
          const changes = { ...header, extensions: { ...current.extensions, ...given } };
          if (deliverTo === undefined) return changes;
          const next = yield* Effect.transposeOption(Option.map(deliverTo, drafting.destination));
          return {
            ...changes,
            ...(yield* snapshots(company, current.supplierId, next)),
            deliverTo: next,
            lines: yield* drafting.redirected(current.lines, next),
          };
        }),
      );
    }),
    addLine: Effect.fn("PurchaseOrders.addLine")(function* (id, raw, version) {
      const input = yield* validated(PurchaseOrder.LineInput, raw);
      yield* authorize("update", id);
      return yield* edit(store.load(id, version), "add-line", (current, company) =>
        Effect.map(linesFor(company, current, [input]), (added) => ({
          lines: [...current.lines, ...added],
        })),
      );
    }),
    updateLine: Effect.fn("PurchaseOrders.updateLine")(function* (id, lineId, raw, version) {
      const input = yield* validated(PurchaseOrder.LineUpdate, raw);
      yield* authorize("update", id);
      return yield* edit(store.load(id, version), "update-line", (current, { rounding }) =>
        Effect.gen(function* () {
          yield* Effect.fromResult(Orders.checkCurrency(current, Orders.pricesIn(input)));
          const line = yield* Effect.fromResult(Orders.lineOf(current.lines, lineId));
          const next = Orders.changedLine(line, input, rounding.mode);
          return { lines: Arr.map(current.lines, (each) => (each.id === lineId ? next : each)) };
        }),
      );
    }),
    removeLine: Effect.fn("PurchaseOrders.removeLine")(function* (id, lineId, version) {
      yield* authorize("update", id);
      return yield* edit(store.load(id, version), "remove-line", (current) =>
        Effect.gen(function* () {
          const line = yield* Effect.fromResult(Orders.lineOf(current.lines, lineId));
          yield* release([line]);
          return { lines: Arr.filter(current.lines, (each) => each.id !== lineId) };
        }),
      );
    }),
    submit: Effect.fn("PurchaseOrders.submit")(function* (id, comment, version) {
      yield* authorize("submit", id);
      return yield* change(store.load(id, version), (current, company) =>
        Effect.gen(function* () {
          yield* inState(current, ["draft"], "submit");
          yield* checkComplete(current, company);
          const submission = yield* approvals.ask(
            PurchaseOrder.ENTITY,
            id,
            yield* attributesOf(current),
            comment,
          );
          const rejected = Option.none();
          if (Option.isSome(submission)) {
            const { requestId } = submission.value;
            return Orders.decided(current, { rejected, submission }, (next) => [
              happened(PurchaseOrderEvent.Submitted, {
                ...PurchaseOrderEvent.payloadOf(next),
                requestId,
              }),
            ]);
          }
          const approved = Option.some({
            ...(yield* Audit.stamp),
            total: current.totals.total,
          });
          return Orders.named(current, { rejected, approved }, PurchaseOrderEvent.Approved);
        }),
      );
    }),
    revise: Effect.fn("PurchaseOrders.revise")(function* (id, version) {
      yield* authorize("update", id);
      return yield* change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          if (Option.isSome(current.proposal)) {
            yield* approvals.withdraw(current.proposal);
            return Orders.named(current, { proposal: Option.none() }, PurchaseOrderEvent.Updated);
          }
          yield* inState(current, ["submitted", "approved"], "revise");
          yield* approvals.withdraw(current.submission);
          return Orders.named(
            current,
            { submission: Option.none(), approved: Option.none() },
            PurchaseOrderEvent.Updated,
          );
        }),
      );
    }),
    send: Effect.fn("PurchaseOrders.send")(function* (id, version) {
      yield* authorize("send", id);
      return yield* change(store.load(id, version), (current, company) =>
        Effect.gen(function* () {
          yield* inState(current, ["approved"], "send");
          const { supplierId, deliverTo } = current;
          const sent = Option.some({ ...(yield* Audit.stamp), reason: Option.none() });
          return Orders.decided(
            current,
            { ...(yield* snapshots(company, supplierId, deliverTo)), sent },
            (next) => [happened(PurchaseOrderEvent.Sent, PurchaseOrderEvent.expectedOf(next))],
          );
        }),
      );
    }),
    amend: Effect.fn("PurchaseOrders.amend")(function* (id, raw, version) {
      const {
        reason,
        lines = [],
        addLines = [],
        ...header
      } = yield* validated(PurchaseOrder.AmendInput, raw);
      yield* authorize("amend", id);
      return yield* change(
        store.load(id, version),
        Effect.fnUntraced(function* (current, company) {
          yield* inState(current, Orders.active, "amend");
          yield* checkSettled(current);
          const amending = {
            reason: Option.fromUndefinedOr(reason),
            header,
            lines,
            added: Arr.isReadonlyArrayNonEmpty(addLines)
              ? yield* linesFor(company, current, addLines)
              : [],
          };
          const next = yield* Effect.fromResult(
            Orders.amendedOrder(current, amending, company.rounding.mode),
          );
          const { total } = next.totals;
          const isDearer = !Option.exists(current.approved, (approval) =>
            BigDecimal.isLessThanOrEqualTo(total.amount, approval.total.amount),
          );
          const submission = isDearer
            ? yield* approvals.ask(PurchaseOrder.ENTITY, id, yield* attributesOf(next), reason)
            : Option.none();
          const decided: Decided<PurchaseOrder.PurchaseOrder> = yield* Option.match(submission, {
            onNone: () =>
              Effect.flatMap(Audit.stamp, (stamp) =>
                Effect.fromResult(Writing.applied(current, amending, company, stamp)),
              ),
            onSome: (waiting) =>
              Effect.succeed(
                Orders.decided(
                  current,
                  { proposal: Option.some({ ...waiting, ...amending, total }) },
                  (after) => [
                    happened(PurchaseOrderEvent.Submitted, {
                      ...PurchaseOrderEvent.payloadOf(after),
                      requestId: waiting.requestId,
                    }),
                  ],
                ),
              ),
          });
          return decided;
        }),
      );
    }),
    cancel: Effect.fn("PurchaseOrders.cancel")(function* (id, raw = {}, version) {
      const input = yield* validated(PurchaseOrder.CancelInput, raw);
      yield* authorize("cancel", id);
      return yield* change(store.load(id, version), (current, company) =>
        Effect.gen(function* () {
          yield* inState(current, ["draft", "submitted", "approved", ...Orders.active], "cancel");
          yield* checkSettled(current);
          const decided = yield* Effect.fromResult(
            Orders.cancelled(
              current,
              input,
              yield* Audit.stamp,
              Option.fromUndefinedOr(input.reason),
              company.rounding.mode,
            ),
          );
          yield* approvals.withdraw(current.submission);
          const { next } = decided;
          const wasEmpty = Writing.emptied(current);
          yield* release(
            next.status === "cancelled"
              ? next.lines
              : Arr.filter(
                  Writing.emptied(next),
                  (line) => !Arr.some(wasEmpty, (each) => each.id === line.id),
                ),
          );
          return decided;
        }),
      );
    }),
    close: Effect.fn("PurchaseOrders.close")(function* (id, version) {
      yield* authorize("close", id);
      return yield* change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* inState(current, ["received"], "close");
          yield* checkSettled(current);
          const closed = Option.some({ ...(yield* Audit.stamp), reason: Option.none() });
          return Orders.named(current, { closed }, PurchaseOrderEvent.Closed);
        }),
      );
    }),
    reopen: Effect.fn("PurchaseOrders.reopen")(function* (id, version) {
      yield* authorize("reopen", id);
      return yield* change(store.load(id, version), (current) =>
        Effect.as(
          inState(current, ["closed"], "reopen"),
          Orders.named(current, { closed: Option.none() }, PurchaseOrderEvent.Reopened),
        ),
      );
    }),
    archive: Effect.fn("PurchaseOrders.archive")(setArchived("archive")),
    restore: Effect.fn("PurchaseOrders.restore")(setArchived("restore")),
  };
};

/** The {@link PurchaseOrders} service's layer. */
export const layer: Layer.Layer<
  PurchaseOrders,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(PurchaseOrders, Effect.map(dependencies, serviceOf));
