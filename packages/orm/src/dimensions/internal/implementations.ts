/** What `Dimensions` and `DimensionValues` do, over the stores. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Dimension from "@thomasfosterau/effect-biz/dimensions/Dimension";
import * as DimensionEvent from "@thomasfosterau/effect-biz/dimensions/DimensionEvent";
import type * as Dimensions from "@thomasfosterau/effect-biz/dimensions/Dimensions";
import * as DimensionValue from "@thomasfosterau/effect-biz/dimensions/DimensionValue";
import * as DimensionValueEvent from "@thomasfosterau/effect-biz/dimensions/DimensionValueEvent";
import type * as DimensionValues from "@thomasfosterau/effect-biz/dimensions/DimensionValues";
import * as DimensionSet from "@thomasfosterau/effect-biz/DimensionSet";
import {
  lifecycle,
  lifecycleTools,
  patched,
  refuseIf,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { DimensionStores } from "./stores.js";

const given = Option.fromUndefinedOr;

/** What an input names, when it names something. */
const namedBy = (id?: Option.Option<DimensionSet.ValueId>) => Option.flatten(given(id));

const violation = (code: string, reason: string) =>
  new BizError.BusinessRuleViolation({
    code: `dimensions.${code}`,
    reason,
    details: Option.none(),
  });

/** What `Dimensions` calls. */
export const dimensions = Effect.fnUntraced(function* () {
  const { dimensions: repository } = yield* DimensionStores;
  const { transact, insert, change, generate, ...common } = lifecycle(yield* lifecycleTools, {
    entity: Dimension.ENTITY,
    repository,
    events: DimensionEvent,
    payload: DimensionEvent.payloadOf,
  });
  const implementation: Dimensions.Implementation = {
    ...common,
    create: Effect.fnUntraced(function* (input) {
      const id = yield* generate(Dimension.DimensionId);
      const audit = yield* Audit.created;
      const next = new Dimension.Dimension({
        level: "line",
        ...input,
        id,
        validFrom: given(input.validFrom),
        validTo: given(input.validTo),
        audit,
      });
      yield* Effect.fromResult(Dimension.check(next));
      return yield* transact(
        Effect.gen(function* () {
          const { items } = yield* repository.find(
            { eq: { code: input.code }, archived: "include" },
            { limit: 1 },
          );
          yield* refuseIf(
            Array.isReadonlyArrayNonEmpty(items),
            () => new BizError.AlreadyExists({ entity: Dimension.ENTITY, key: input.code }),
          );
          return yield* insert(next);
        }),
      );
    }),
    update: (id, input, version) =>
      change(id, given(version), (current) => {
        const next = new Dimension.Dimension(patched(current, input));
        return Effect.as(Effect.fromResult(Dimension.check(next)), next);
      }),
  };

  return implementation;
});

/** What `DimensionValues` calls. */
export const values = Effect.fnUntraced(function* () {
  const stores = yield* DimensionStores;
  const { values: repository, hold } = stores;
  const { transact, insert, change, generate, archive, restore, ...common } = lifecycle(
    yield* lifecycleTools,
    {
      entity: DimensionValue.ENTITY,
      repository,
      events: DimensionValueEvent,
      payload: DimensionValueEvent.payloadOf,
    },
  );

  /** Runs a command on a value with the values of its dimension held. */
  const holding = <A, E, R>(
    id: DimensionSet.ValueId,
    command: (value: DimensionValue.DimensionValue) => Effect.Effect<A, E, R>,
  ) =>
    Effect.gen(function* () {
      // A value's dimension never changes, so it may be read before it is held.
      const value = yield* repository.get(id);
      return yield* transact(Effect.andThen(hold(value.dimensionId), command(value)));
    });

  /** What an id of the input names, or else an error at its field. */
  const active = (
    dimensionId: Dimension.DimensionId,
    field: "parentId" | "replacedById",
    id: DimensionSet.ValueId,
  ) =>
    Effect.flatMap(repository.getMany([id]), (found) =>
      Effect.fromOption(
        Array.findFirst(
          found,
          (each) => each.dimensionId === dimensionId && !Audit.isArchived(each),
        ),
        () => BizError.invalid([field], "Not an active value of the dimension"),
      ),
    );

  /** Refuses a value that comes back to itself when followed by a field. */
  const checkAcyclic = (
    self: DimensionSet.ValueId,
    field: "parentId" | "replacedById",
    next: Option.Option<DimensionSet.ValueId>,
    refusal: () => BizError.BusinessRuleViolation,
  ): Effect.Effect<
    void,
    Effect.Error<ReturnType<typeof repository.getMany>> | BizError.BusinessRuleViolation,
    Effect.Services<ReturnType<typeof repository.getMany>>
  > =>
    Option.match(next, {
      onNone: () => Effect.void,
      onSome: (id) =>
        Effect.andThen(
          refuseIf(id === self, refusal),
          Effect.flatMap(repository.getMany([id]), (found) =>
            checkAcyclic(
              self,
              field,
              Option.flatMap(Array.head(found), (each) => each[field]),
              refusal,
            ),
          ),
        ),
    });

  /** Checks what another value is named by, where an input names one. */
  const checkNamed = (
    { id, dimensionId }: Pick<DimensionValue.DimensionValue, "id" | "dimensionId">,
    field: "parentId" | "replacedById",
    other: Option.Option<DimensionSet.ValueId>,
    refusal: () => BizError.BusinessRuleViolation,
  ) =>
    Option.match(other, {
      onNone: () => Effect.void,
      onSome: (found) =>
        Effect.andThen(
          checkAcyclic(id, field, Option.some(found), refusal),
          active(dimensionId, field, found),
        ),
    });

  /** Adds what some values lead to, until there is nothing new. */
  const following = (
    ids: ReadonlyArray<DimensionSet.ValueId>,
    found: ReadonlyArray<DimensionValue.DimensionValue> = [],
  ): ReturnType<typeof repository.getMany> =>
    Array.isReadonlyArrayEmpty(ids)
      ? Effect.succeed(found)
      : Effect.flatMap(repository.getMany(ids), (next) => {
          const known = Array.appendAll(found, next);
          const named = Array.flatMap(next, ({ parentId, replacedById }) =>
            Array.getSomes([parentId, replacedById]),
          );
          return following(
            Array.difference(
              Array.dedupe(named),
              Array.map(known, ({ id }) => id),
            ),
            known,
          );
        });

  const implementation: DimensionValues.Implementation = {
    ...common,
    related: (ids) => following(Array.dedupe(ids)),
    create: Effect.fnUntraced(function* (input) {
      const { dimensionId, code } = input;
      const id = yield* generate(DimensionSet.ValueId);
      const audit = yield* Audit.created;
      const next = new DimensionValue.DimensionValue({
        ...input,
        id,
        parentId: given(input.parentId),
        validFrom: given(input.validFrom),
        validTo: given(input.validTo),
        replacedById: Option.none(),
        audit,
      });
      yield* Effect.fromResult(DimensionValue.check(next));
      return yield* transact(
        Effect.gen(function* () {
          const [dimension] = yield* stores.dimensions.getMany([dimensionId]);
          yield* refuseIf(dimension === undefined || Audit.isArchived(dimension), () =>
            BizError.invalid(["dimensionId"], "Not an active dimension"),
          );
          yield* hold(dimensionId);
          yield* refuseIf(
            yield* stores.hasCode(dimensionId, code),
            () => new BizError.AlreadyExists({ entity: DimensionValue.ENTITY, key: code }),
          );
          if (input.parentId !== undefined) yield* active(dimensionId, "parentId", input.parentId);

          return yield* insert(next);
        }),
      );
    }),
    update: (id, input, version) =>
      holding(id, () =>
        change(id, given(version), (current) =>
          Effect.gen(function* () {
            const next = new DimensionValue.DimensionValue(patched(current, input));
            yield* Effect.fromResult(DimensionValue.check(next));
            yield* checkNamed(current, "parentId", namedBy(input.parentId), () =>
              violation("value-cycle", "A value is not part of itself"),
            );
            yield* checkNamed(current, "replacedById", namedBy(input.replacedById), () =>
              violation("replacement-cycle", "A value does not take its own place"),
            );

            return next;
          }),
        ),
      ),
    archive: (id, version) =>
      holding(id, (value) =>
        Effect.gen(function* () {
          yield* refuseIf(yield* stores.isInUse(value), () =>
            violation(
              "value-in-use",
              `Another value is part of ${value.code} or is replaced by it`,
            ),
          );
          return yield* archive(id, version);
        }),
      ),
    restore: (id, version) => holding(id, () => restore(id, version)),
  };

  return implementation;
});
