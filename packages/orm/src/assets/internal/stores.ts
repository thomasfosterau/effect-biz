/** The repositories of assets: they check no policy or rule and record no event. */

import * as Asset from "@thomasfosterau/effect-biz/assets/Asset";
import * as Placement from "@thomasfosterau/effect-biz/assets/Placement";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Entity from "@thomasfosterau/effect-biz/Entity";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import type * as Query from "@thomasfosterau/effect-biz/Query";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { keptById } from "../../internal/kept.js";
import * as Repository from "../../Repository.js";
import { conditions, when } from "../../sql/internal/conditions.js";
import * as Internal from "./tables.js";

const given = Option.fromUndefinedOr;

/** What the placements of an asset are asked by. */
interface PlacementsQuery {
  readonly assetId: Asset.AssetId;
  /** They had started by this day. */
  readonly startedBy?: CalendarDate.CalendarDate;
  readonly order: Query.Direction;
}

const make = Effect.fnUntraced(function* () {
  const tables = yield* Internal.tables;
  const { sql, among, inside } = yield* conditions;
  const assets = yield* Repository.make({
    table: tables.assets,
    entity: Entity.make(Asset.ENTITY, Asset.Asset),
    filterable: { companyId: "id", number: "text", category: "text", status: "text" },
    searchable: ["number", "description"],
  });
  const placements = yield* Repository.make({
    table: tables.placements,
    entity: Entity.make(Placement.ENTITY, Placement.Placement),
    filterable: { assetId: "id", assetVersion: "number" },
  });
  const registers = keptById(
    "AssetRegister",
    yield* Repository.make({
      table: tables.registers,
      entity: Entity.make("AssetRegister", Internal.RegisterRow),
      filterable: {},
    }),
  );
  const columns = tables.assets;

  return {
    assets: {
      ...assets,
      find: (query: Asset.AssetQuery, request: Page.Request = {}) =>
        assets.findWhere(query, request, [
          ...Option.toArray(
            Option.map(
              given(query.serialNumber),
              (number) => sql`lower(${sql(columns.serialNumber.name)}) = lower(${number})`,
            ),
          ),
          ...when(given(query.parentIds), (ids) => among(columns.parentId.name, ids)),
          ...when(given(query.warehouseIds), (ids) =>
            inside(columns.place.name, ["warehouseId"], ids),
          ),
          ...when(given(query.locationIds), (ids) =>
            inside(columns.place.name, ["locationId"], ids),
          ),
          ...when(given(query.custodianIds), (ids) => among(columns.custodianId.name, ids)),
          ...when(given(query.departmentIds), (ids) => among(columns.departmentId.name, ids)),
          ...when(given(query.receiptLineIds), (ids) => among(columns.receiptLineId.name, ids)),
        ]),
    },
    placements: {
      insert: placements.insert,
      of: ({ assetId, startedBy, order }: PlacementsQuery, request: Page.Request = {}) =>
        placements.findWhere(
          { eq: { assetId }, sort: [{ field: "assetVersion", direction: order }] },
          request,
          Array.map(
            Option.toArray(given(startedBy)),
            (day) => sql`${sql(tables.placements.startsOn.name)} <= ${day}`,
          ),
        ),
    },
    /**
     * Keeps every other command that changes what is part of what in the
     * company out until the open unit of work commits: of two at once, the
     * later runs again. What is read after it is still so then.
     */
    hold: (id: Tenancy.CompanyId) =>
      Effect.flatMap(
        registers.of(id),
        Option.match({
          onNone: () =>
            Effect.asVoid(
              Effect.flatMap(Audit.created, (audit) =>
                registers.insert(new Internal.RegisterRow({ id, audit })),
              ),
            ),
          onSome: (held) =>
            Effect.asVoid(Effect.catchTag(registers.update(held), "InvalidTransition", Effect.die)),
        }),
      ),
  };
});

type Repositories = Effect.Success<ReturnType<typeof make>>;

/** The repositories of assets over the host's database, by what they keep. */
export class AssetStores extends Context.Service<AssetStores, Repositories>()(
  "@effect-biz/orm/assets/internal/stores/AssetStores",
) {
  /** All of them, made once for whatever shares this layer. */
  static readonly layer = Layer.effect(AssetStores, make());
}
