/** What `Replenishment` does, over the stores. */

import * as Asking from "./asking.js";
import * as Suggesting from "./suggesting.js";
import * as Writing from "./writing.js";
import * as Actor from "@thomasfosterau/effect-biz/Actor";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import { expecting, fieldsOf, happened } from "@thomasfosterau/effect-biz/ProviderInternal";
import type * as Document from "@thomasfosterau/effect-biz/purchasing/Document";
import { totalOf, violation } from "@thomasfosterau/effect-biz/purchasing/ProviderInternal";
import * as PurchaseOrder from "@thomasfosterau/effect-biz/purchasing/PurchaseOrder";
import * as PurchaseRequisition from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisition";
import * as Replenishment from "@thomasfosterau/effect-biz/purchasing/Replenishment";
import * as Suggestion from "@thomasfosterau/effect-biz/purchasing/Suggestion";
import * as SuggestionEvent from "@thomasfosterau/effect-biz/purchasing/SuggestionEvent";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Eq from "effect/Equal";
import * as Option from "effect/Option";
import * as O from "effect/Order";

const dependencies = Effect.all(
  {
    suggesting: Suggesting.makeSuggesting,
    asking: Asking.makeAsking,
    writing: Writing.makeWriting,
    unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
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
}: Effect.Success<typeof dependencies>): Replenishment.Implementation => {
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
    suggest: Effect.fnUntraced(function* (input) {
      const companyId = yield* Tenancy.currentCompany;
      return yield* UnitOfWork.within(unitOfWork, suggest(companyId, input));
    }),
    find: Effect.fnUntraced(function* (query, request) {
      return yield* repository.find(query, request);
    }),
    suggestions: Effect.fnUntraced(function* (query = {}, request) {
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
    accept: Effect.fnUntraced(function* ({ ids, as = "orders" }) {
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
    dismiss: Effect.fnUntraced(function* ({ ids, reason }) {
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

/** What `Replenishment` calls. */
export const replenishment = Effect.map(dependencies, serviceOf);
