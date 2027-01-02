/** Unit: what the resolver reads for a document, with stand-ins that answer only for what they are asked. */
import { layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Audit from "../../src/Audit.ts";
import * as Authorization from "../../src/Authorization.ts";
import * as CalendarDate from "../../src/CalendarDate.ts";
import * as DimensionSet from "../../src/DimensionSet.ts";
import * as Defaults from "../../src/dimensions/Defaults.ts";
import * as Dimension from "../../src/dimensions/Dimension.ts";
import * as DimensionDefaults from "../../src/dimensions/DimensionDefaults.ts";
import * as Dimensions from "../../src/dimensions/Dimensions.ts";
import * as DimensionSettings from "../../src/dimensions/DimensionSettings.ts";
import * as DimensionValue from "../../src/dimensions/DimensionValue.ts";
import * as DimensionValues from "../../src/dimensions/DimensionValues.ts";
import * as LineDimensions from "../../src/dimensions/LineDimensions.ts";
import { expect } from "vite-plus/test";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as NumberSequence from "../../src/NumberSequence.ts";
import * as Tenancy from "../../src/Tenancy.ts";
import { sampleOf } from "../provider.fixtures.ts";

const idOf = (end: string) => `0190a6e4-1c2d-7abc-8def-0000000000${end}`;
const valueId = (end: string) => DimensionSet.ValueId.make(idOf(end));
const [perth, tower, nobodys] = [valueId("a1"), valueId("b1"), valueId("ff")];

const rows = Effect.fnUntraced(function* () {
  const open = { validFrom: Option.none(), validTo: Option.none() };
  const kept = { ...fieldsOf(yield* sampleOf(Audit.AuditFields)), archivedAt: Option.none() };
  const dimension = { ...fieldsOf(yield* sampleOf(Dimension.Dimension)), ...open, audit: kept };
  const value = {
    ...fieldsOf(yield* sampleOf(DimensionValue.DimensionValue)),
    ...open,
    parentId: Option.none(),
    replacedById: Option.none(),
    audit: kept,
  };
  const centre = Dimension.DimensionId.make(idOf("d1"));
  const project = Dimension.DimensionId.make(idOf("d2"));

  return {
    dimensions: [
      new Dimension.Dimension({ ...dimension, id: centre, code: "centre", level: "line" }),
      new Dimension.Dimension({ ...dimension, id: project, code: "project", level: "line" }),
    ],
    values: [
      new DimensionValue.DimensionValue({ ...value, id: perth, dimensionId: centre }),
      new DimensionValue.DimensionValue({ ...value, id: tower, dimensionId: project }),
    ],
    defaults: [
      new Defaults.Defaults({
        ...fieldsOf(yield* sampleOf(Defaults.Defaults)),
        entityKind: "Product",
        entityId: "desk",
        dimensions: { centre: perth },
      }),
    ],
  };
});

const standIns = Layer.unwrap(
  Effect.map(rows(), ({ dimensions, values, defaults }) =>
    Layer.mergeAll(
      Layer.mock(Dimensions.Dimensions)({
        find: () => Effect.succeed({ items: dimensions, nextCursor: Option.none() }),
      }),
      Layer.mock(DimensionValues.DimensionValues)({
        related: (ids) => Effect.succeed(Array.filter(values, ({ id }) => Array.contains(ids, id))),
      }),
      Layer.mock(DimensionSettings.DimensionSettings)({ get: Effect.succeedNone }),
      Layer.mock(DimensionDefaults.DimensionDefaults)({
        of: (records) =>
          Effect.succeed(
            Array.filter(defaults, (each) =>
              Array.some(records, ({ entityId }) => entityId === each.entityId),
            ),
          ),
      }),
    ),
  ),
);

layer(LineDimensions.layer.pipe(Layer.provide(standIns)))("the resolver", (it) => {
  it.effect("reads all that a document names, for a company that has set nothing", () =>
    Effect.gen(function* () {
      const lineDimensions = yield* LineDimensions.LineDimensions;
      const { lines, problems } = yield* lineDimensions.resolve({
        documentType: NumberSequence.DocumentType.make("sales.order"),
        on: CalendarDate.CalendarDate.make("2026-07-01"),
        dimensions: { project: tower },
        lines: [
          { id: "1", sources: { product: [{ entityKind: "Product", entityId: "desk" }] } },
          { id: "2", dimensions: { centre: nobodys } },
        ],
      });
      expect(Array.map(lines, ({ dimensions }) => dimensions)).toEqual([
        { centre: perth, project: tower },
        { centre: nobodys, project: tower },
      ]);
      expect(Array.map(problems, ({ lineId, code }) => [lineId, code])).toEqual([
        ["2", "dimensions.value-not-usable"],
      ]);
    }).pipe(
      Authorization.withActor(),
      Auth.System.provide("test"),
      Tenancy.withCompany(Tenancy.CompanyId.make(idOf("c1"))),
      Tenancy.withTenant(Tenancy.TenantId.make(idOf("c0"))),
    ),
  );
});
