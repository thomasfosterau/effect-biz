/** The repositories of dimensions: they check no policy or rule and record no event. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Dimension from "@thomasfosterau/effect-biz/dimensions/Dimension";
import * as DimensionValue from "@thomasfosterau/effect-biz/dimensions/DimensionValue";
import type * as DimensionSet from "@thomasfosterau/effect-biz/DimensionSet";
import * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as StorageInternal from "@thomasfosterau/effect-biz/sql/StorageInternal";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Repository from "../../Repository.js";
import { tables, TreeRow } from "./tables.js";

const make = Effect.fnUntraced(function* () {
  const declared = yield* tables;
  const { sql } = yield* StorageInternal.conditions;
  const dimensions = yield* Repository.make({
    table: declared.dimensions,
    entity: Entity.make(Dimension.ENTITY, Dimension.Dimension),
    filterable: { code: "text", name: "text", level: "text" },
    searchable: ["code", "name"],
  });
  const values = yield* Repository.make({
    table: declared.values,
    entity: Entity.make(DimensionValue.ENTITY, DimensionValue.DimensionValue),
    filterable: { dimensionId: "id", code: "text", name: "text" },
    searchable: ["code", "name"],
  });
  const trees = yield* Repository.make({
    table: declared.trees,
    entity: Entity.make("DimensionTree", TreeRow),
    filterable: {},
  });

  const { code, parentId, replacedById } = declared.values;

  return {
    dimensions,
    values,
    /** Whether a dimension has a value of this code, whatever its case, archived or not. */
    hasCode: (dimensionId: Dimension.DimensionId, given: DimensionValue.Code) =>
      Effect.map(
        values.findWhere({ eq: { dimensionId }, archived: "include" }, { limit: 1 }, [
          sql`lower(${sql(code.name)}) = lower(${given})`,
        ]),
        ({ items }) => Array.isReadonlyArrayNonEmpty(items),
      ),
    /** Whether a value that is not archived is part of this one, or is replaced by it. */
    isInUse: ({
      dimensionId,
      id,
    }: {
      dimensionId: Dimension.DimensionId;
      id: DimensionSet.ValueId;
    }) =>
      Effect.map(
        values.findWhere({ eq: { dimensionId } }, { limit: 1 }, [
          sql`(${sql(parentId.name)} = ${id} OR ${sql(replacedById.name)} = ${id})`,
        ]),
        ({ items }) => Array.isReadonlyArrayNonEmpty(items),
      ),
    /**
     * Keeps every other command that changes a dimension's values out until the
     * open unit of work commits: of two at once, the later runs again. Call it
     * before anything else that reads or writes, so that what is then read is
     * still so when it commits.
     */
    hold: (id: Dimension.DimensionId) =>
      trees.get(id).pipe(
        Effect.flatMap(trees.update),
        Effect.catchTag("NotFound", () =>
          Effect.flatMap(Audit.created, (audit) => trees.insert(new TreeRow({ id, audit }))),
        ),
        Effect.catchTags({ AlreadyExists: Effect.die, InvalidTransition: Effect.die }),
        Effect.asVoid,
      ),
  };
});

type Repositories = Effect.Success<ReturnType<typeof make>>;

/** The repositories of dimensions over the host's database, by what they keep. */
export class DimensionStores extends Context.Service<DimensionStores, Repositories>()(
  "@effect-biz/orm/dimensions/internal/stores/DimensionStores",
) {
  /** All of them, made once for whatever shares this layer. */
  static readonly layer = Layer.effect(DimensionStores, make());
}
