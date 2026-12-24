/**
 * The replenishment service: turns what stock or a plan needs into
 * suggestions of what to order of whom, and those into draft orders or a
 * draft requisition.
 *
 * What is needed comes from inventory or planning, through the subscribers
 * that `./PurchasingSubscriber` makes or the workflow of
 * `./ReplenishmentWorkflow`. A suggestion orders at least the supplier's
 * minimum, and a multiple of theirs, at their price, and says when to order
 * by their lead time.
 *
 * See {@link Replenishment} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Eq from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Actor from "../Actor.js";
import * as Audit from "../Audit.js";
import * as Authorization from "../Authorization.js";
import * as DomainEvent from "../DomainEvent.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import * as Tenancy from "../Tenancy.js";
import * as UnitOfWork from "../UnitOfWork.js";
import type * as Document from "./Document.js";
import { totalOf } from "./internal/amounts.js";
import * as Asking from "./internal/asking.js";
import { fieldsOf } from "../internal/copying.js";
import { authorizing, expecting, happened, validated } from "../internal/service.js";
import { violation } from "./internal/service.js";
import * as Suggesting from "./internal/suggesting.js";
import * as Writing from "./internal/writing.js";
import * as PurchaseOrder from "./PurchaseOrder.js";
import * as PurchaseOrders from "./PurchaseOrders.js";
import * as PurchaseRequisition from "./PurchaseRequisition.js";
import * as PurchaseRequisitions from "./PurchaseRequisitions.js";
import * as Suggestion from "./Suggestion.js";
import * as SuggestionEvent from "./SuggestionEvent.js";
import type * as SuggestionRepository from "./SuggestionRepository.js";

const verbs = ["suggest", "list", "accept", "dismiss"] as const;

/** What a caller may do with suggestions. */
export type Verb = (typeof verbs)[number];

/**
 * The actions this service authorises, on `PurchaseSuggestion::"*"`, for the
 * host's `AuthorizationModel`.
 */
export const actions: Authorization.Catalogue<"purchase-suggestion", Verb> =
  Authorization.catalogue({
    resource: "purchase-suggestion",
    entityType: Suggestion.ENTITY,
    verbs,
  });

/** What a command on suggestions gives: each as it is after. */
type Settled = Effect.Effect<
  ReadonlyArray<Suggestion.Suggestion>,
  PurchaseOrders.ChangeError,
  Parties.CallContext
>;

/** The replenishment service's shape. */
export interface Service {
  /**
   * Suggests what to order for what a run of the current company's found to be
   * needed. A run's need of a variant in a warehouse counts once, and takes
   * the place of what an earlier run needed that is open still. It gives those
   * that are new or changed.
   */
  readonly suggest: (
    input: Suggestion.SuggestInput,
  ) => Effect.Effect<
    ReadonlyArray<Suggestion.Suggestion>,
    PurchaseOrders.ChangeError,
    Parties.CallContext | Tenancy.CompanyContext
  >;
  /** One page of the tenant's that match, whatever became of them. */
  readonly find: (
    query: SuggestionRepository.SuggestionQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<Suggestion.Suggestion>,
    PurchaseRequisitions.FindError,
    Parties.CallContext
  >;
  /**
   * One page of those that are open and match, together by supplier, currency
   * and warehouse. A group that is on two pages is in both.
   */
  readonly suggestions: (
    query?: SuggestionRepository.SuggestionQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<Suggestion.Group>,
    PurchaseRequisitions.FindError,
    Parties.CallContext
  >;
  /**
   * Accepts suggestions. They become draft orders, one for each supplier,
   * currency and warehouse, on the terms there are now; or with
   * `as: "requisition"` a draft requisition, for whoever may not order
   * without approval. It takes `purchase-order:create` or
   * `purchase-requisition:create` too.
   *
   * Each document commits by itself. When one fails, those before it stay, and
   * calling again with the same suggestions goes on with the rest.
   */
  readonly accept: (input: Suggestion.AcceptInput) => Settled;
  /** Dismisses open suggestions. A later run may suggest the same again. */
  readonly dismiss: (input: Suggestion.DismissInput) => Settled;
}

/**
 * The {@link Replenishment} service.
 *
 * @example
 * ```ts
 * import * as Replenishment from "@thomasfosterau/effect-biz/purchasing/Replenishment";
 *
 * console.log(Replenishment.actions.action("accept")); // "purchase-suggestion:accept"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Replenishment extends Context.Service<Replenishment, Service>()(
  "@effect-biz/purchasing/Replenishment/Replenishment",
) {}

const dependencies = Effect.all(
  {
    suggesting: Suggesting.makeSuggesting,
    asking: Asking.makeAsking,
    writing: Writing.makeWriting,
    unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
    authorizer: Effect.service(Auth.Authorizer.Authorizer),
  },
  { concurrency: 1 },
);

const currencyOf = ({ proposed }: Suggestion.Suggestion) =>
  Option.map(proposed, ({ total }) => total.currency);

/** Whether two suggestions go on one order. */
const isTogether = (left: Suggestion.Suggestion, right: Suggestion.Suggestion) =>
  left.companyId === right.companyId &&
  left.warehouseId === right.warehouseId &&
  Eq.equals(left.supplierId, right.supplierId) &&
  Eq.equals(currencyOf(left), currencyOf(right));

const isOneCompany = (left: Suggestion.Suggestion, right: Suggestion.Suggestion) =>
  left.companyId === right.companyId;

const groupsBy = (
  suggestions: ReadonlyArray<Suggestion.Suggestion>,
  isSame: typeof isTogether,
): ReadonlyArray<Arr.NonEmptyReadonlyArray<Suggestion.Suggestion>> =>
  Arr.map(Arr.dedupeWith(suggestions, isSame), (first) => [
    first,
    ...Arr.filter(suggestions, (each) => each !== first && isSame(first, each)),
  ]);

const groupOf = (
  suggestions: Arr.NonEmptyReadonlyArray<Suggestion.Suggestion>,
): Suggestion.Group => {
  const first = Arr.headNonEmpty(suggestions);
  const currency = currencyOf(first);
  return {
    supplierId: first.supplierId,
    warehouseId: first.warehouseId,
    currency,
    total: Option.map(currency, (code) =>
      totalOf(
        code,
        Arr.map(
          Arr.flatMap(suggestions, ({ proposed }) => Option.toArray(proposed)),
          ({ total }) => total,
        ),
      ),
    ),
    suggestions,
  };
};

const destinationOf = ({ warehouseId }: Suggestion.Suggestion): Document.Destination => ({
  _tag: "Warehouse",
  warehouseId,
});

/** The earliest day that any of some suggestions is needed. */
const neededBy = (suggestions: ReadonlyArray<Suggestion.Suggestion>) =>
  Arr.head(Arr.sort(Arr.getSomes(Arr.map(suggestions, (each) => each.neededBy)), O.String));

/** What accepted a suggestion. */
type Became = Partial<Pick<Suggestion.Suggestion, "orderId" | "requisitionId">>;

const serviceOf = ({
  suggesting: { repository, store, companies, drafting, suggest },
  asking,
  writing,
  unitOfWork,
  authorizer,
}: Effect.Success<typeof dependencies>): Service => {
  const authorize = authorizing(authorizer, actions);
  const authorizeOrder = authorizing(authorizer, PurchaseOrders.actions);
  const authorizeRequisition = authorizing(authorizer, PurchaseRequisitions.actions);

  const loadAll = (ids: ReadonlyArray<Suggestion.SuggestionId>) =>
    Effect.forEach(Arr.dedupe(ids), (id) => store.load(id), { concurrency: 1 });

  /** Those that are to be settled; what was settled so before is left alone. */
  const openIn = Effect.fnUntraced(function* (
    suggestions: ReadonlyArray<Suggestion.Suggestion>,
    status: "accepted" | "dismissed",
  ) {
    const rest = Arr.filter(suggestions, (each) => each.status !== status);
    yield* Effect.forEach(
      rest,
      (each) =>
        expecting(Suggestion.ENTITY, each, ["open"], status === "accepted" ? "accept" : "dismiss"),
      { concurrency: 1, discard: true },
    );
    return rest;
  });

  const settle = Effect.fnUntraced(function* (
    current: Suggestion.Suggestion,
    status: "accepted" | "dismissed",
    reason: Option.Option<string>,
    became: Became = {},
  ) {
    const next = new Suggestion.Suggestion({
      ...fieldsOf(current),
      ...became,
      status,
      settled: Option.some({ ...(yield* Audit.stamp), reason }),
    });
    const about = SuggestionEvent.payloadOf(next);
    return yield* store
      .save(current, {
        next,
        events: [
          status === "accepted"
            ? happened(SuggestionEvent.Accepted, {
                ...about,
                orderId: next.orderId,
                requisitionId: next.requisitionId,
              })
            : happened(SuggestionEvent.Dismissed, about),
        ],
      })
      .pipe(Tenancy.withCompany(current.companyId));
  });

  /** Accepts some suggestions of one company in one transaction, into what `open` makes of them. */
  const acceptWith = <E, R>(
    ids: ReadonlyArray<Suggestion.SuggestionId>,
    open: (
      suggestions: Arr.NonEmptyReadonlyArray<Suggestion.Suggestion>,
    ) => Effect.Effect<Became, E, R>,
  ) =>
    UnitOfWork.within(
      unitOfWork,
      Effect.gen(function* () {
        const suggestions = yield* openIn(yield* loadAll(ids), "accepted");
        if (!Arr.isReadonlyArrayNonEmpty(suggestions)) return;
        const became = yield* open(suggestions);
        yield* Effect.forEach(
          suggestions,
          (each) => settle(each, "accepted", Option.none(), became),
          { concurrency: 1, discard: true },
        );
      }),
    );

  const intoOrder = (group: Arr.NonEmptyReadonlyArray<Suggestion.Suggestion>) =>
    Effect.gen(function* () {
      const orderId = yield* drafting.generate(PurchaseOrder.PurchaseOrderId);
      yield* acceptWith(
        Arr.map(group, ({ id }) => id),
        Effect.fnUntraced(function* (suggestions) {
          const first = Arr.headNonEmpty(suggestions);
          if (Option.isNone(first.proposed)) {
            return yield* violation("no-price", "Nobody has a price for it", {
              variantId: first.variantId,
            });
          }
          const { supplierId, total } = first.proposed.value;
          const company = yield* companies.get(first.companyId);
          yield* writing
            .open(company, orderId, {
              supplierId,
              input: { currency: total.currency, deliverTo: destinationOf(first) },
              wanted: Arr.map(suggestions, ({ variantId, quantity }) => ({ variantId, quantity })),
            })
            .pipe(Tenancy.withCompany(company.id));
          return { orderId: Option.some(orderId) };
        }),
      );
    });

  const intoRequisition = (group: Arr.NonEmptyReadonlyArray<Suggestion.Suggestion>) =>
    Effect.gen(function* () {
      const requisitionId = yield* drafting.generate(PurchaseRequisition.PurchaseRequisitionId);
      const { kind, id } = yield* Actor.current;
      yield* acceptWith(
        Arr.map(group, (each) => each.id),
        Effect.fnUntraced(function* (suggestions) {
          const company = yield* companies.get(Arr.headNonEmpty(suggestions).companyId);
          const needed = neededBy(suggestions);
          yield* asking
            .open(company, requisitionId, new DomainEvent.ActorRef({ kind, id }), {
              source: Arr.every(suggestions, ({ source }) => source === "planning")
                ? "planning"
                : "replenishment",
              ...(Option.isSome(needed) && { neededBy: needed.value }),
              lines: Arr.map(suggestions, (each) => ({
                variantId: each.variantId,
                quantity: each.quantity,
                deliverTo: destinationOf(each),
                ...(Option.isSome(each.supplierId) && { supplierId: each.supplierId.value }),
              })),
            })
            .pipe(Tenancy.withCompany(company.id));
          return { requisitionId: Option.some(requisitionId) };
        }),
      );
    });

  return {
    suggest: Effect.fn("Replenishment.suggest")(function* (raw) {
      const input = yield* validated(Suggestion.SuggestInput, raw);
      yield* authorize("suggest", "*");
      const companyId = yield* Tenancy.currentCompany;
      return yield* UnitOfWork.within(unitOfWork, suggest(companyId, input));
    }),
    find: Effect.fn("Replenishment.find")(function* (query, request) {
      yield* authorize("list", "*");
      return yield* repository.find(query, request);
    }),
    suggestions: Effect.fn("Replenishment.suggestions")(function* (query = {}, request) {
      yield* authorize("list", "*");
      const { items, nextCursor } = yield* repository.find(
        {
          ...query,
          eq: { ...query.eq, status: "open" },
          sort: [{ field: "warehouseId" }],
        },
        request,
      );
      return { items: Arr.map(groupsBy(items, isTogether), groupOf), nextCursor };
    }),
    accept: Effect.fn("Replenishment.accept")(function* (raw) {
      const { ids, as = "orders" } = yield* validated(Suggestion.AcceptInput, raw);
      yield* authorize("accept", "*");
      yield* as === "orders" ? authorizeOrder("create", "*") : authorizeRequisition("create", "*");
      const suggestions = yield* openIn(yield* loadAll(ids), "accepted");
      // One transaction for each: a company's numbers are taken one at a time.
      yield* as === "orders"
        ? Effect.forEach(groupsBy(suggestions, isTogether), intoOrder, {
            concurrency: 1,
            discard: true,
          })
        : Effect.forEach(groupsBy(suggestions, isOneCompany), intoRequisition, {
            concurrency: 1,
            discard: true,
          });
      return yield* loadAll(ids);
    }),
    dismiss: Effect.fn("Replenishment.dismiss")(function* (raw) {
      const { ids, reason } = yield* validated(Suggestion.DismissInput, raw);
      yield* authorize("dismiss", "*");
      yield* UnitOfWork.within(
        unitOfWork,
        Effect.gen(function* () {
          yield* Effect.forEach(
            yield* openIn(yield* loadAll(ids), "dismissed"),
            (each) => settle(each, "dismissed", Option.fromUndefinedOr(reason)),
            { concurrency: 1, discard: true },
          );
        }),
      );
      return yield* loadAll(ids);
    }),
  };
};

/** The {@link Replenishment} service's layer. */
export const layer: Layer.Layer<
  Replenishment,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(Replenishment, Effect.map(dependencies, serviceOf));
