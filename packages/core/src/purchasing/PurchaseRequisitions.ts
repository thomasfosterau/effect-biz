/**
 * The requisitions service: what somebody asks the company to buy, and having
 * it approved.
 *
 * Who approves one is the company's approval policy for
 * `PurchaseRequisition`, by its estimated total, its department and cost
 * centre, and the categories of what it asks for. `./PurchasingSubscriber`
 * takes the decision back to it. An approved one is bought through
 * `./PurchaseOrders`, or priced first through `./RequestsForQuotation`.
 *
 * See {@link PurchaseRequisitions} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Actor from "../Actor.js";
import * as Audit from "../Audit.js";
import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import * as DomainEvent from "../DomainEvent.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import * as Tenancy from "../Tenancy.js";
import * as UnitOfWork from "../UnitOfWork.js";
import * as Asking from "./internal/asking.js";
import * as Document from "./Document.js";
import * as Requisitions from "./internal/requisitions.js";
import { authorizing, expecting, happened, validated } from "../internal/service.js";
import { violation } from "./internal/service.js";
import { approving } from "../workflow/internal/asking.js";
import * as Writing from "./internal/writing.js";
import * as PurchaseRequisition from "./PurchaseRequisition.js";
import * as PurchaseRequisitionEvent from "./PurchaseRequisitionEvent.js";
import type * as PurchaseRequisitionRepository from "./PurchaseRequisitionRepository.js";

const verbs = [
  "create",
  "read",
  "list",
  "update",
  "submit",
  "close",
  "archive",
  "restore",
] as const;

/** What a caller may do with requisitions. */
export type Verb = (typeof verbs)[number];

/**
 * The actions this service authorises, on `PurchaseRequisition::"<id>"` or
 * `PurchaseRequisition::"*"`, for the host's `AuthorizationModel`.
 */
export const actions: Authorization.Catalogue<"purchase-requisition", Verb> =
  Authorization.catalogue({
    resource: "purchase-requisition",
    entityType: PurchaseRequisition.ENTITY,
    verbs,
  });

/** What a list may fail with. */
export type FindError = BizError.Forbidden | BizError.Unavailable | BizError.ValidationError;

/** What a command on something stored may fail with. */
export type ChangeError = Parties.CommandError | BizError.BusinessRuleViolation;

type Id = PurchaseRequisition.PurchaseRequisitionId;

type Changed = Effect.Effect<
  PurchaseRequisition.PurchaseRequisition,
  ChangeError,
  Parties.CallContext
>;

/** The requisitions service's shape. A command given a `version` refuses any other. */
export interface Service {
  /** Drafts a requisition of the current company's, for whoever calls. */
  readonly create: (
    input: PurchaseRequisition.CreateInput,
  ) => Effect.Effect<
    PurchaseRequisition.PurchaseRequisition,
    ChangeError,
    Parties.CallContext | Tenancy.CompanyContext
  >;
  /** The one with this id. */
  readonly get: (
    id: Id,
  ) => Effect.Effect<
    PurchaseRequisition.PurchaseRequisition,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
  /** One page of the tenant's that match. */
  readonly find: (
    query: PurchaseRequisitionRepository.PurchaseRequisitionQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<PurchaseRequisition.PurchaseRequisition>,
    FindError,
    Parties.CallContext
  >;
  /** Changes what a draft says besides its lines. */
  readonly update: (id: Id, input: PurchaseRequisition.UpdateInput, version?: number) => Changed;
  /** Adds a line to a draft. */
  readonly addLine: (id: Id, input: PurchaseRequisition.LineInput, version?: number) => Changed;
  /** Changes a line of a draft. */
  readonly updateLine: (
    id: Id,
    lineId: PurchaseRequisition.LineId,
    input: PurchaseRequisition.LineUpdate,
    version?: number,
  ) => Changed;
  /** Removes a line of a draft. */
  readonly removeLine: (id: Id, lineId: PurchaseRequisition.LineId, version?: number) => Changed;
  /**
   * Submits a draft for approval. It takes `approval-request:request` too, and
   * is approved at once when the company's policy asks for nobody. Every line
   * needs an estimate (`purchasing.no-estimate`), as the policy goes by what
   * they come to.
   */
  readonly submit: (id: Id, comment?: string, version?: number) => Changed;
  /**
   * Makes a requisition that was submitted, approved or rejected a draft
   * again, and withdraws what waits for approval. It is refused once
   * something was done about a line (`purchasing.already-sourced`).
   */
  readonly revise: (id: Id, version?: number) => Changed;
  /** Closes a requisition: nothing more is bought for it. */
  readonly close: (id: Id, reason?: string, version?: number) => Changed;
  /** Archives a requisition that is a draft or is over: it changes no more until it is restored. */
  readonly archive: (id: Id, version?: number) => Changed;
  /** Restores an archived one. */
  readonly restore: (id: Id, version?: number) => Changed;
}

/**
 * The {@link PurchaseRequisitions} service.
 *
 * @example
 * ```ts
 * import * as PurchaseRequisitions from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisitions";
 *
 * console.log(PurchaseRequisitions.actions.action("submit")); // "purchase-requisition:submit"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class PurchaseRequisitions extends Context.Service<PurchaseRequisitions, Service>()(
  "@effect-biz/purchasing/PurchaseRequisitions/PurchaseRequisitions",
) {}

const dependencies = Effect.all(
  {
    changing: Writing.changing,
    asking: Asking.makeAsking,
    approvals: approving,
    authorizer: Effect.service(Auth.Authorizer.Authorizer),
  },
  { concurrency: 1 },
);

const lineOf = (
  { lines }: PurchaseRequisition.PurchaseRequisition,
  id: PurchaseRequisition.LineId,
) =>
  Effect.fromOption(
    Arr.findFirst(lines, (line) => line.id === id),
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
  authorizer,
}: Effect.Success<typeof dependencies>): Service => {
  const authorize = authorizing(authorizer, actions);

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
    Effect.fnUntraced(function* (id: Id, version?: number) {
      yield* authorize(verb, id);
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
    create: Effect.fn("PurchaseRequisitions.create")(function* (raw) {
      const input = yield* validated(PurchaseRequisition.CreateInput, raw);
      yield* authorize("create", "*");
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
    get: Effect.fn("PurchaseRequisitions.get")(function* (id) {
      yield* authorize("read", id);
      return yield* repository.get(id);
    }),
    find: Effect.fn("PurchaseRequisitions.find")(function* (query, request) {
      yield* authorize("list", "*");
      yield* registry.checkConditions(PurchaseRequisition.ENTITY, query.extensions);
      return yield* repository.find(query, request);
    }),
    update: Effect.fn("PurchaseRequisitions.update")(function* (id, raw, version) {
      const { deliverTo, requestedForId, extensions, ...rest } = yield* validated(
        PurchaseRequisition.UpdateInput,
        raw,
      );
      yield* authorize("update", id);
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
    addLine: Effect.fn("PurchaseRequisitions.addLine")(function* (id, raw, version) {
      const input = yield* validated(PurchaseRequisition.LineInput, raw);
      yield* authorize("update", id);
      return yield* edit(store.load(id, version), "add-line", (current, company) =>
        Effect.map(linesOf(company, current.currency, [input]), (added) => ({
          lines: [...current.lines, ...added],
        })),
      );
    }),
    updateLine: Effect.fn("PurchaseRequisitions.updateLine")(function* (id, lineId, raw, version) {
      const { deliverTo, supplierId, description, ...rest } = yield* validated(
        PurchaseRequisition.LineUpdate,
        raw,
      );
      yield* authorize("update", id);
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
          return { lines: Arr.map(current.lines, (each) => (each.id === lineId ? next : each)) };
        }),
      );
    }),
    removeLine: Effect.fn("PurchaseRequisitions.removeLine")(function* (id, lineId, version) {
      yield* authorize("update", id);
      return yield* edit(store.load(id, version), "remove-line", (current) =>
        Effect.as(lineOf(current, lineId), {
          lines: Arr.filter(current.lines, (each) => each.id !== lineId),
        }),
      );
    }),
    submit: Effect.fn("PurchaseRequisitions.submit")(function* (id, comment, version) {
      yield* authorize("submit", id);
      return yield* change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* inState(current, ["draft"], "submit");
          if (!Arr.isReadonlyArrayNonEmpty(current.lines)) {
            return yield* violation("no-lines", "There is nothing on it");
          }
          const unknown = Arr.findFirst(current.lines, ({ estimatedPrice }) =>
            Option.isNone(estimatedPrice),
          );
          if (Option.isSome(unknown)) {
            return yield* violation("no-estimate", "Say what each line is expected to cost", {
              lineId: unknown.value.id,
            });
          }
          const submission = yield* approvals.ask(
            PurchaseRequisition.ENTITY,
            id,
            {
              amount: current.total,
              ...Writing.chargedTo(current),
              categories: Arr.dedupe(
                Arr.flatMap(current.lines, ({ categoryId }) => Option.toArray(categoryId)),
              ),
            },
            comment,
          );
          if (Option.isNone(submission)) {
            const approved = Option.some({ ...(yield* Audit.stamp), reason: Option.none() });
            return Requisitions.changedRequisition(
              current,
              { approved },
              PurchaseRequisitionEvent.Approved,
            );
          }
          const next = Requisitions.settledRequisition(current, { submission });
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
    revise: Effect.fn("PurchaseRequisitions.revise")(function* (id, version) {
      yield* authorize("update", id);
      return yield* change(store.load(id, version), (current) =>
        Effect.gen(function* () {
          yield* inState(current, ["submitted", "approved", "rejected"], "revise");
          if (!Arr.every(current.lines, Requisitions.isLoose)) {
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
    close: Effect.fn("PurchaseRequisitions.close")(function* (id, raw, version) {
      const reason = raw === undefined ? undefined : yield* validated(Document.Text, raw);
      yield* authorize("close", id);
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
    archive: Effect.fn("PurchaseRequisitions.archive")(setArchived("archive")),
    restore: Effect.fn("PurchaseRequisitions.restore")(setArchived("restore")),
  };
};

/** The {@link PurchaseRequisitions} service's layer. */
export const layer: Layer.Layer<
  PurchaseRequisitions,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(PurchaseRequisitions, Effect.map(dependencies, serviceOf));
