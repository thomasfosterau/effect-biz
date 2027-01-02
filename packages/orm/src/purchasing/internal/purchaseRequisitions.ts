/** What `PurchaseRequisitions` does, over the stores. */

import { aboutParty, settling } from "../../internal/settling.js";
import * as Asking from "./asking.js";
import { aboutWarehouse } from "./places.js";
import * as Writing from "./writing.js";
import * as Actor from "@thomasfosterau/effect-biz/Actor";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import { expecting, happened, todayAt } from "@thomasfosterau/effect-biz/ProviderInternal";
import { Requisitions, violation } from "@thomasfosterau/effect-biz/purchasing/ProviderInternal";
import * as PurchaseRequisition from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisition";
import * as PurchaseRequisitionEvent from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisitionEvent";
import * as PurchaseRequisitions from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisitions";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import { approving } from "@thomasfosterau/effect-biz/workflow/ProviderInternal";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

const dependencies = Effect.all(
  {
    changing: Writing.changing,
    asking: Asking.makeAsking,
    approvals: approving,
    settle: settling,
  },
  { concurrency: 1 },
);

const lineOf = (
  { lines }: PurchaseRequisition.PurchaseRequisition,
  id: PurchaseRequisition.LineId,
) =>
  Effect.fromOption(
    Array.findFirst(lines, (line) => line.id === id),
    () => new BizError.NotFound({ entity: "RequisitionLine", id }),
  );

const inState = (
  requisition: PurchaseRequisition.PurchaseRequisition,
  allowed: ReadonlyArray<PurchaseRequisition.Status>,
  command: string,
) => expecting(PurchaseRequisition.ENTITY, requisition, allowed, command);

const serviceOf = ({
  changing: {
    requisitions: repository,
    requisitionStore: store,
    companies,
    unitOfWork,
    changeRequisition: change,
  },
  asking: { drafting, registry, open, destinationIn, survivorIn, linesOf },
  approvals,
  settle,
}: Effect.Success<typeof dependencies>): PurchaseRequisitions.Implementation => {
  const edit = <E, R>(
    load: ReturnType<typeof store.load>,
    command: string,
    changesOf: (
      current: PurchaseRequisition.PurchaseRequisition,
      company: Parameters<Parameters<typeof change>[1]>[1],
    ) => Effect.Effect<Partial<PurchaseRequisition.PurchaseRequisition>, E, R>,
  ) =>
    change(load, (current, company) =>
      Effect.gen(function* () {
        yield* inState(current, ["draft"], command);
        const changes = yield* changesOf(current, company);

        const total = Requisitions.estimateOf(
          { currency: current.currency, lines: changes.lines ?? current.lines },
          company.rounding.mode,
        );
        return Requisitions.changedRequisition(
          current,
          { ...changes, total },
          PurchaseRequisitionEvent.Updated,
        );
      }),
    );

  const setArchived = (verb: "archive" | "restore") =>
    Effect.fnUntraced(function* (id: PurchaseRequisition.PurchaseRequisitionId, version?: number) {
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          const current = yield* store.load(id, version);
          yield* inState(current, ["draft", "rejected", "closed"], verb);
          const stored = yield* repository[verb](id, current.audit.version);
          const event =
            verb === "archive"
              ? PurchaseRequisitionEvent.Archived
              : PurchaseRequisitionEvent.Restored;
          yield* store
            .record(stored, [happened(event, PurchaseRequisitionEvent.payloadOf(stored))])
            .pipe(Tenancy.withCompany(stored.companyId));

          return stored;
        }),
      );
    });

  return {
    create: Effect.fnUntraced(function* (input) {
      const id = yield* drafting.generate(PurchaseRequisition.PurchaseRequisitionId);
      const companyId = yield* Tenancy.currentCompany;
      const { kind, id: actorId } = yield* Actor.current;
      return yield* UnitOfWork.within(
        unitOfWork,
        Effect.flatMap(companies.get(companyId), (company) =>
          open(company, id, new DomainEvent.ActorRef({ kind, id: actorId }), input),
        ),
      );
    }),
    get: Effect.fnUntraced(function* (id) {
      return yield* repository.get(id);
    }),
    find: Effect.fnUntraced(function* (query, request) {
      yield* registry.checkConditions(PurchaseRequisition.ENTITY, query.extensions);
      return yield* repository.find(query, request);
    }),
    update: Effect.fnUntraced(function* (
      id,
      { deliverTo, requestedForId, extensions, ...rest },
      version,
    ) {
      return yield* edit(store.load(id, version), "update", (current) =>
        Effect.gen(function* () {
          const given = yield* registry.validate(PurchaseRequisition.ENTITY, extensions ?? {});

          return {
            ...rest,
            extensions: { ...current.extensions, ...given },
            ...(deliverTo !== undefined && { deliverTo: yield* destinationIn(deliverTo) }),
            ...(requestedForId !== undefined && {
              requestedForId: yield* survivorIn(requestedForId),
            }),
          };
        }),
      );
    }),
    addLine: Effect.fnUntraced(function* (id, input, version) {
      return yield* edit(store.load(id, version), "add-line", (current, company) =>
        Effect.map(linesOf(company, current.currency, [input]), (added) => ({
          lines: [...current.lines, ...added],
        })),
      );
    }),
    updateLine: Effect.fnUntraced(function* (
      id,
      lineId,
      { deliverTo, supplierId, description, ...rest },
      version,
    ) {
      return yield* edit(store.load(id, version), "update-line", (current) =>
        Effect.gen(function* () {
          const line = yield* lineOf(current, lineId);
          if (description !== undefined && Option.isSome(line.variantId)) {
            return yield* BizError.invalid(["description"], "The catalogue says what it is");
          }
          yield* Asking.checkCurrency(current.currency, rest.estimatedPrice ?? Option.none());
          const next: PurchaseRequisition.RequisitionLine = {
            ...line,
            ...rest,
            ...(description !== undefined && { description }),
            ...(deliverTo !== undefined && { deliverTo: yield* destinationIn(deliverTo) }),
            ...(supplierId !== undefined && { supplierId: yield* survivorIn(supplierId) }),
          };

          return { lines: Array.map(current.lines, (each) => (each.id === lineId ? next : each)) };
        }),
      );
    }),
    removeLine: Effect.fnUntraced(function* (id, lineId, version) {
      return yield* edit(store.load(id, version), "remove-line", (current) =>
        Effect.as(lineOf(current, lineId), {
          lines: Array.filter(current.lines, (each) => each.id !== lineId),
        }),
      );
    }),
    submit: Effect.fnUntraced(function* (id, comment, version) {
      return yield* change(store.load(id, version), (current, company) =>
        Effect.gen(function* () {
          yield* inState(current, ["draft"], "submit");
          if (!Array.isReadonlyArrayNonEmpty(current.lines)) {
            return yield* violation("no-lines", "There is nothing on it");
          }
          const unknown = Array.findFirst(current.lines, ({ estimatedPrice }) =>
            Option.isNone(estimatedPrice),
          );
          if (Option.isSome(unknown)) {
            return yield* violation("no-estimate", "Say what each line is expected to cost", {
              lineId: unknown.value.id,
            });
          }
          const lines = yield* settle(
            {
              companyId: company.id,
              documentType: PurchaseRequisition.documentType,
              on: yield* todayAt(company),
              sources: {
                employee: aboutParty(current.requestedForId),
                warehouse: aboutWarehouse(current.deliverTo),
              },
            },
            current.lines,
            (line, dimensions) => ({ ...line, dimensions }),
            {
              aboutLine: ({ supplierId, deliverTo }) => ({
                party: aboutParty(supplierId),
                warehouse: aboutWarehouse(deliverTo),
              }),
            },
          );
          const submission = yield* approvals.ask(
            PurchaseRequisition.ENTITY,
            id,
            {
              amount: current.total,
              ...Writing.chargedTo(current),
              categories: Array.dedupe(
                Array.flatMap(current.lines, ({ categoryId }) => Option.toArray(categoryId)),
              ),
            },
            comment,
          );
          if (Option.isNone(submission)) {
            const approved = Option.some({ ...(yield* Audit.stamp), reason: Option.none() });
            return Requisitions.changedRequisition(
              current,
              { lines, approved },
              PurchaseRequisitionEvent.Approved,
            );
          }

          const next = Requisitions.settledRequisition(current, { lines, submission });
          return {
            next,
            events: [
              happened(PurchaseRequisitionEvent.Submitted, {
                ...PurchaseRequisitionEvent.payloadOf(next),
                requestId: submission.value.requestId,
              }),
            ],
          };
        }),
      );
    }),
    revise: Effect.fnUntraced(function* (id, version) {
      return yield* change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* inState(current, ["submitted", "approved", "rejected"], "revise");
          if (!Array.every(current.lines, Requisitions.isLoose)) {
            return yield* violation(
              "already-sourced",
              "Some of it is on an order or out for quotation",
            );
          }
          yield* approvals.withdraw(current.submission);

          return Requisitions.changedRequisition(
            current,
            { submission: Option.none(), approved: Option.none(), rejected: Option.none() },
            PurchaseRequisitionEvent.Updated,
          );
        }),
      );
    }),
    close: Effect.fnUntraced(function* (id, reason, version) {
      return yield* change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* inState(
            current,
            ["draft", "submitted", "approved", "rejected", "sourced"],
            "close",
          );
          yield* approvals.withdraw(current.submission);
          const closed = Option.some({
            ...(yield* Audit.stamp),
            reason: Option.fromUndefinedOr(reason),
          });

          return Requisitions.changedRequisition(
            current,
            { closed, submission: Option.none() },
            PurchaseRequisitionEvent.Closed,
          );
        }),
      );
    }),
    archive: setArchived("archive"),
    restore: setArchived("restore"),
  };
};

/** What `PurchaseRequisitions` calls. */
export const purchaseRequisitions = Effect.map(dependencies, serviceOf);
