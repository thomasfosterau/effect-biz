/** What `Units` does, over the stores. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Unit from "@thomasfosterau/effect-biz/catalogue/Unit";
import * as UnitEvent from "@thomasfosterau/effect-biz/catalogue/UnitEvent";
import * as Units from "@thomasfosterau/effect-biz/catalogue/Units";
import { lifecycle, lifecycleTools, patched } from "@thomasfosterau/effect-biz/ProviderInternal";
import { unitsIn } from "./reads.js";
import { CatalogueStores } from "./stores.js";

const dependencies = Effect.all(
  {
    units: CatalogueStores.from("units"),
    products: CatalogueStores.from("products"),
    tools: lifecycleTools,
  },
  { concurrency: 1 },
);

const serviceOf = ({
  units,
  products,
  tools,
}: Effect.Success<typeof dependencies>): Units.Implementation => {
  const { transact, insert, change, generate, ...common } = lifecycle(tools, {
    entity: Unit.ENTITY,
    repository: units,
    events: UnitEvent,
    payload: ({ id }: Unit.Unit) => ({ unitId: id }),
  });
  return {
    ...common,
    create: Effect.fnUntraced(function* (input) {
      const id = yield* generate(Unit.UnitId);
      return yield* transact(
        Effect.gen(function* () {
          if (HashMap.has(yield* unitsIn(units), input.code)) {
            return yield* new BizError.AlreadyExists({ entity: Unit.ENTITY, key: input.code });
          }
          return yield* insert(new Unit.Unit({ ...input, id, audit: yield* Audit.created }));
        }),
      );
    }),
    update: Effect.fnUntraced(function* (id, input, version) {
      return yield* change(id, Option.fromUndefinedOr(version), (unit) =>
        Effect.succeed(new Unit.Unit(patched(unit, input))),
      );
    }),
    all: Effect.gen(function* () {
      const every = yield* unitsIn(units, "exclude");

      return Array.fromIterable(HashMap.values(every));
    }).pipe(Effect.withSpan("Units.all")),
    convert: Effect.fnUntraced(function* (quantity, to, { productId, rounding } = {}) {
      const known = yield* unitsIn(units);
      const packaging = productId === undefined ? undefined : yield* products.get(productId);
      return yield* Effect.fromResult(
        Unit.convert(known, quantity, to, {
          ...(packaging !== undefined && { packaging }),
          ...(rounding !== undefined && { rounding }),
        }),
      );
    }),
  };
};

/** What `Units` calls. */
export const units = Effect.map(dependencies, serviceOf);
