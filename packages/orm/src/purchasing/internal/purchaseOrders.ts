/** What `PurchaseOrders` does, over the stores. */

import { aboutParty, settling } from "../../internal/settling.js";
import { aboutWarehouse } from "./places.js";
import * as Writing from "./writing.js";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import {
  expecting,
  fieldsOf,
  happened,
  type Decided,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import {
  Approving,
  Orders,
  Requisitions,
  violation,
} from "@thomasfosterau/effect-biz/purchasing/ProviderInternal";
import * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
import * as PurchaseOrderEvent from "@thomasfosterau/effect-biz/purchasing/PurchaseOrderEvent";
import * as PurchaseOrders from "@thomasfosterau/effect-biz/purchasing/PurchaseOrders";
import * as PurchaseRequisition from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisition";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import { approving } from "@thomasfosterau/effect-biz/workflow/ProviderInternal";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Result from "effect/Result";

const dependencies = Effect.all(
  {
    changing: Writing.changing,
    writing: Writing.makeWriting,
    approvals: approving,
    settle: settling,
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

/** What an amendment changes and adds, with the dimensions that the order's lines are to keep. */
const withDimensionsOf = (
  settled: ReadonlyArray<PurchaseOrder.OrderLine>,
  { lines, added }: Pick<Orders.Amending, "lines" | "added">,
): Pick<Orders.Amending, "lines" | "added"> => ({
  lines: Array.map(lines, (line) =>
    Option.match(
      Option.filter(
        Array.findFirst(settled, ({ id }) => id === line.lineId),
        () => line.dimensions !== undefined,
      ),
      { onNone: () => line, onSome: ({ dimensions }) => ({ ...line, dimensions }) },
    ),
  ),
  added: Array.filter(settled, ({ id }) => Array.some(added, (line) => line.id === id)),
});

/** Lines of a requisition that one order may be for. */
interface Group {
  readonly supplierId: Party.PartyId;
  readonly deliverTo: PurchaseRequisition.RequisitionLine["deliverTo"];
  readonly lineIds: ReadonlyArray<PurchaseRequisition.LineId>;
}

type Place = Pick<Group, "supplierId" | "deliverTo">;

const isTogether = (left: Place, right: Place) =>
  left.supplierId === right.supplierId && Equal.equals(left.deliverTo, right.deliverTo);

const grouped = (
  { deliverTo: usual, id: requisitionId }: PurchaseRequisition.PurchaseRequisition,
  lines: ReadonlyArray<PurchaseRequisition.RequisitionLine>,
  given: Option.Option<Party.PartyId>,
): Result.Result<ReadonlyArray<Group>, BizError.BusinessRuleViolation> =>
  Result.map(
    Result.all(
      Array.map(lines, (line) =>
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
      Array.map(Array.dedupeWith(each, isTogether), ({ supplierId, deliverTo }): Group => ({
        supplierId,
        deliverTo,
        lineIds: Array.map(
          Array.filter(each, (other) => isTogether(other, { supplierId, deliverTo })),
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
  settle,
}: Effect.Success<typeof dependencies>): PurchaseOrders.Implementation => {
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

  /** An order's lines with the dimensions that they are to keep. */
  const settledLines = (
    order: PurchaseOrder.PurchaseOrder,
    before: ReadonlyArray<PurchaseOrder.OrderLine> = [],
  ) =>
    settle(
      {
        companyId: order.companyId,
        documentType: PurchaseOrder.documentType,
        on: order.orderedOn,
        sources: {
          party: aboutParty(Option.some(order.supplierId)),
          warehouse: aboutWarehouse(order.deliverTo),
        },
      },
      order.lines,
      (line, dimensions) => new PurchaseOrder.OrderLine({ ...fieldsOf(line), dimensions }),
      { before },
    );

  /** What an approval policy's rules may ask of an order. */
  const attributesOf = Effect.fnUntraced(function* (order: PurchaseOrder.PurchaseOrder) {
    const variantIds = Array.flatMap(order.lines, ({ variantId }) => Option.toArray(variantId));
    const { productOf } = yield* drafting.catalogueOf(variantIds);

    const categories = Array.flatMap(variantIds, (id) =>
      Option.toArray(
        Option.flatMap(Result.getSuccess(productOf(id)), ({ categoryId }) => categoryId),
      ),
    );
    return {
      amount: order.totals.total,
      ...Writing.chargedTo(order),
      categories: Array.dedupe(categories),
    };
  });

  /** Refuses an order that no supplier could fill. */
  const checkComplete = Effect.fnUntraced(function* (
    { lines, supplierId, deliverTo, totals: { total } }: PurchaseOrder.PurchaseOrder,
    company: Company.Company,
  ) {
    if (!Array.isReadonlyArrayNonEmpty(lines)) {
      return yield* violation("no-lines", "There is nothing on it");
    }
    if (Option.isNone(deliverTo) && Array.some(lines, ({ kind }) => kind !== "direct")) {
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
    Effect.fnUntraced(function* (id: PurchaseOrder.PurchaseOrderId, version?: number) {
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
    create: Effect.fnUntraced(function* ({ supplierId, lines = [], ...input }) {
      const id = yield* drafting.generate(PurchaseOrder.PurchaseOrderId);
      const companyId = yield* Tenancy.currentCompany;
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.flatMap(companies.get(companyId), (company) =>
          open(company, id, { supplierId, input, wanted: lines }),
        ),
      );
    }),
    createFromRequisition: Effect.fnUntraced(function* (requisitionId, input = {}) {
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
                wanted: Array.map(lines, (line) => Requisitions.wantedOf(requisition, line)),
              }).pipe(Tenancy.withCompany(company.id));
            }),
          );
        }),
        { concurrency: 1 },
      );
    }),
    get: Effect.fnUntraced(function* (id) {
      return yield* repository.get(id);
    }),
    find: Effect.fnUntraced(function* (query, request) {
      yield* registry.checkConditions(PurchaseOrder.ENTITY, query.extensions);
      return yield* repository.find(query, request);
    }),
    update: Effect.fnUntraced(function* (id, { deliverTo, extensions, ...header }, version) {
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
    addLine: Effect.fnUntraced(function* (id, input, version) {
      return yield* edit(store.load(id, version), "add-line", (current, company) =>
        Effect.map(linesFor(company, current, [input]), (added) => ({
          lines: [...current.lines, ...added],
        })),
      );
    }),
    updateLine: Effect.fnUntraced(function* (id, lineId, input, version) {
      return yield* edit(store.load(id, version), "update-line", (current, { rounding }) =>
        Effect.gen(function* () {
          yield* Effect.fromResult(Orders.checkCurrency(current, Orders.pricesIn(input)));
          const line = yield* Effect.fromResult(Orders.lineOf(current.lines, lineId));

          const next = Orders.changedLine(line, input, rounding.mode);
          return { lines: Array.map(current.lines, (each) => (each.id === lineId ? next : each)) };
        }),
      );
    }),
    removeLine: Effect.fnUntraced(function* (id, lineId, version) {
      return yield* edit(store.load(id, version), "remove-line", (current) =>
        Effect.gen(function* () {
          const line = yield* Effect.fromResult(Orders.lineOf(current.lines, lineId));
          yield* release([line]);

          return { lines: Array.filter(current.lines, (each) => each.id !== lineId) };
        }),
      );
    }),
    submit: Effect.fnUntraced(function* (id, comment, version) {
      return yield* change(store.load(id, version), (current, company) =>
        Effect.gen(function* () {
          yield* inState(current, ["draft"], "submit");
          yield* checkComplete(current, company);
          const lines = yield* settledLines(current);
          const submission = yield* approvals.ask(
            PurchaseOrder.ENTITY,
            id,
            yield* attributesOf(current),
            comment,
          );
          const rejected = Option.none();
          if (Option.isSome(submission)) {
            const { requestId } = submission.value;
            return Orders.decided(current, { lines, rejected, submission }, (next) => [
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

          return Orders.named(current, { lines, rejected, approved }, PurchaseOrderEvent.Approved);
        }),
      );
    }),
    revise: Effect.fnUntraced(function* (id, version) {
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
    send: Effect.fnUntraced(function* (id, version) {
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
    amend: Effect.fnUntraced(function* (
      id,
      { reason, lines = [], addLines = [], ...header },
      version,
    ) {
      return yield* change(
        store.load(id, version),
        Effect.fnUntraced(function* (current, company) {
          yield* inState(current, Orders.active, "amend");
          yield* checkSettled(current);
          const asked = {
            reason: Option.fromUndefinedOr(reason),
            header,
            lines,
            added: Array.isReadonlyArrayNonEmpty(addLines)
              ? yield* linesFor(company, current, addLines)
              : [],
          };
          const settled = yield* settledLines(
            yield* Effect.fromResult(Orders.amendedOrder(current, asked, company.rounding.mode)),
            current.lines,
          );
          const amending = { ...asked, ...withDimensionsOf(settled, asked) };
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
                Effect.fromResult(Approving.applied(current, amending, company, stamp)),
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
    cancel: Effect.fnUntraced(function* (id, input = {}, version) {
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
              : Array.filter(
                  Writing.emptied(next),
                  (line) => !Array.some(wasEmpty, (each) => each.id === line.id),
                ),
          );

          return decided;
        }),
      );
    }),
    close: Effect.fnUntraced(function* (id, version) {
      return yield* change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* inState(current, ["received"], "close");
          yield* checkSettled(current);
          const closed = Option.some({ ...(yield* Audit.stamp), reason: Option.none() });

          return Orders.named(current, { closed }, PurchaseOrderEvent.Closed);
        }),
      );
    }),
    reopen: Effect.fnUntraced(function* (id, version) {
      return yield* change(store.load(id, version), (current) =>
        Effect.as(
          inState(current, ["closed"], "reopen"),
          Orders.named(current, { closed: Option.none() }, PurchaseOrderEvent.Reopened),
        ),
      );
    }),
    archive: setArchived("archive"),
    restore: setArchived("restore"),
  };
};

/** What `PurchaseOrders` calls. */
export const purchaseOrders = Effect.map(dependencies, serviceOf);
