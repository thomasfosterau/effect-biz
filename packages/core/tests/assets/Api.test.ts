/** Unit: both surfaces ask the same of the services, whatever provider is beneath them. */
import { it, layer } from "@effect/vitest";
import * as Asset from "@thomasfosterau/effect-biz/assets/Asset";
import * as AssetEvent from "@thomasfosterau/effect-biz/assets/AssetEvent";
import * as Department from "@thomasfosterau/effect-biz/hr/Department";
import * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as Location from "@thomasfosterau/effect-biz/inventory/Location";
import * as PersonalData from "@thomasfosterau/effect-biz/PersonalData";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import * as String from "effect/String";
import { describe, expect } from "vite-plus/test";
import { as } from "../catalogue/fixtures.ts";
import { callEverything, StandIn } from "../provider.fixtures.ts";
import { clients, host, HostApi, rpcs, signIn } from "./fixtures.ts";

const uuid = "0190a6e4-1c2d-7abc-8def-0123456789ab";

const everything = Effect.gen(function* () {
  return yield* callEverything({ api: HostApi, rpcs, clients: yield* clients });
}).pipe(as("ana"));

layer(host, { buildPerTest: true })("assets over any provider", (it) => {
  it.effect("ask for the same method on each surface", () =>
    Effect.gen(function* () {
      yield* signIn("ana");
      const { http, rpc } = yield* everything;
      expect(rpc).toMatchInlineSnapshot(`
        {
          "asset-acquisitions.asset.capitalise": "Acquisitions.capitalise",
          "asset-files.file.add": "AssetFiles.add",
          "asset-files.file.download": "AssetFiles.download",
          "asset-files.file.list": "AssetFiles.list",
          "asset-files.file.remove": "AssetFiles.remove",
          "assets.asset.archive": "Assets.archive",
          "assets.asset.create": "Assets.create",
          "assets.asset.dispose": "Assets.dispose",
          "assets.asset.get": "Assets.get",
          "assets.asset.list": "Assets.find",
          "assets.asset.merge": "Assets.merge",
          "assets.asset.placement-on": "Assets.placementOn",
          "assets.asset.placements": "Assets.placements",
          "assets.asset.restore": "Assets.restore",
          "assets.asset.set-status": "Assets.setStatus",
          "assets.asset.split": "Assets.split",
          "assets.asset.transfer": "Assets.transfer",
          "assets.asset.update": "Assets.update",
        }
      `);
      expect(http).toEqual(rpc);
    }).pipe(as("ana")),
  );

  it.effect("ask for nothing on behalf of those who may not", () =>
    Effect.gen(function* () {
      yield* signIn("lee");
      const { http, rpc } = yield* everything;
      expect(
        Record.filter({ ...http, ...rpc }, (outcome) => !String.startsWith(": Forbidden")(outcome)),
      ).toEqual({});
    }).pipe(as("ana")),
  );

  it.effect("are found by where they are and who has them, as either surface asks", () =>
    Effect.gen(function* () {
      yield* signIn("ana");
      const { http, rpc } = yield* clients;
      const { answer, given } = yield* StandIn;
      yield* Ref.set(answer, { items: [], nextCursor: Option.none() });
      const one = {
        serialNumber: "AB-1",
        parentId: Asset.AssetId.make(uuid),
        warehouseId: Location.WarehouseId.make(uuid),
        locationId: Location.LocationId.make(uuid),
        custodianId: Employee.EmployeeId.make(uuid),
        departmentId: Department.DepartmentId.make(uuid),
      };
      const holding = {
        serialNumber: one.serialNumber,
        parentIds: [one.parentId],
        warehouseIds: [one.warehouseId],
        locationIds: [one.locationId],
        custodianIds: [one.custodianId],
        departmentIds: [one.departmentId],
      };

      yield* http.assets["asset.list"]({ query: { ...one, page: { size: 5 } } });
      expect(yield* Ref.get(given)).toMatchObject([holding, { limit: 5 }]);
      yield* rpc["assets.asset.list"]({ query: {}, page: { limit: 5 }, holding });
      expect(yield* Ref.get(given)).toMatchObject([holding, { limit: 5 }]);
    }).pipe(as("ana")),
  );
});

describe("the contract of assets", () => {
  it("is these operations", () => {
    const { paths } = OpenApi.fromApi(HostApi);
    const operations = Array.flatMap(Record.toEntries(paths), ([path, methods]) =>
      Record.toEntries(
        Record.filter(
          { get: methods.get, post: methods.post, patch: methods.patch, delete: methods.delete },
          Predicate.isNotUndefined,
        ),
      ).map(([method, { operationId }]) => [operationId, `${method} ${path}`] as const),
    );
    const byName = Record.fromEntries(operations);
    expect(byName).toMatchInlineSnapshot(`
      {
        "asset-acquisitions.asset.capitalise": "post /assets/capitalise",
        "asset-files.file.add": "post /assets/{id}/files",
        "asset-files.file.download": "get /assets/{id}/files/{fileId}",
        "asset-files.file.list": "get /assets/{id}/files",
        "asset-files.file.remove": "delete /assets/{id}/files/{fileId}",
        "assets.asset.archive": "post /assets/{id}/archive",
        "assets.asset.create": "post /assets",
        "assets.asset.dispose": "post /assets/{id}/dispose",
        "assets.asset.get": "get /assets/{id}",
        "assets.asset.list": "get /assets",
        "assets.asset.merge": "post /assets/{id}/merge",
        "assets.asset.placement-on": "get /assets/{id}/placement-on/{day}",
        "assets.asset.placements": "get /assets/{id}/placements",
        "assets.asset.restore": "post /assets/{id}/restore",
        "assets.asset.set-status": "post /assets/{id}/set-status",
        "assets.asset.split": "post /assets/{id}/split",
        "assets.asset.transfer": "post /assets/{id}/transfer",
        "assets.asset.update": "patch /assets/{id}",
      }
    `);
    expect(Record.keys(byName).toSorted()).toEqual([...rpcs.requests.keys()].toSorted());
  });

  it("puts nobody's address in an event", () => {
    expect(
      AssetEvent.auditTrail.filter(({ event }) => PersonalData.isPersonal(event.payload)),
    ).toEqual([]);
    expect(PersonalData.isPersonal(Asset.Asset.fields.place)).toBe(true);
  });
});
