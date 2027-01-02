import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as DimensionDefaults from "@thomasfosterau/effect-biz/dimensions/DimensionDefaults";
import * as Dimensions from "@thomasfosterau/effect-biz/dimensions/Dimensions";
import * as DimensionSettings from "@thomasfosterau/effect-biz/dimensions/DimensionSettings";
import type * as DimensionValue from "@thomasfosterau/effect-biz/dimensions/DimensionValue";
import * as DimensionValues from "@thomasfosterau/effect-biz/dimensions/DimensionValues";
import * as LineDimensions from "@thomasfosterau/effect-biz/dimensions/LineDimensions";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as DocumentDimensions from "@thomasfosterau/effect-biz/DocumentDimensions";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Foundation from "../../src/sql/Foundation.ts";
import * as Migrator from "../../src/sql/Migrator.ts";
import * as SqlOutbox from "../../src/sql/SqlOutbox.ts";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Result from "effect/Result";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import * as LookUp from "../../src/LookUp.ts";
import * as DocumentLink from "../../src/dimensions/DocumentLink.ts";
import * as Stored from "../../src/dimensions/Dimensions.ts";
import type { Database, On } from "../databases.ts";

/** The suite does anything, and the link what it says that it does. */
const authorizer = Layer.orDie(
  Auth.Authorizer.Authorizer.layer({
    policies: [
      Auth.Policy.permit({
        id: "test",
        principal: Auth.Policy.eq(Auth.System.ref("test")),
      }),
      ...LookUp.policies([DocumentLink.lookUp]),
    ],
    model: Authorization.model({
      principals: [Auth.System.entityType],
      catalogues: [
        Dimensions.actions,
        DimensionValues.actions,
        DimensionSettings.actions,
        DimensionDefaults.actions,
      ],
    }),
  }),
);

const servicesOn = <E>(database: Layer.Layer<Database, E>) =>
  DocumentLink.layer.pipe(
    Layer.provideMerge(LineDimensions.layer),
    Layer.provideMerge(Stored.layer),
    Layer.provide([EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer())), authorizer]),
    Layer.provide(
      Layer.effectDiscard(Effect.orDie(Migrator.run([Foundation.module, Stored.module]))),
    ),
    Layer.provideMerge(Layer.merge(database, Id.layerSequential)),
  );

const inTenant = (id: string) => Tenancy.withTenant(Tenancy.TenantId.make(id));

const asTest = <A, E, R>(self: Effect.Effect<A, E, R>) =>
  self.pipe(
    Authorization.withActor(),
    Auth.System.provide("test"),
    Tenancy.withCompany(Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0000000000c1")),
    inTenant("0190a6e4-1c2d-7abc-8def-0123456789ab"),
  );

const elsewhere = inTenant("0190a6e4-1c2d-7abc-8def-0123456789ff");

const own = Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0000000000c1");

const other = Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0000000000c2");

const last = Option.some(CalendarDate.CalendarDate.make("2026-06-30"));

const refusalOf = <A, R>(
  self: Effect.Effect<A, { readonly _tag: string; readonly code?: string }, R>,
) => Effect.map(Effect.flip(self), ({ _tag, code }) => code ?? _tag);

/** A dimension, and how to add values to it. */
const newDimension = Effect.fnUntraced(function* (code: string) {
  const dimensions = yield* Dimensions.Dimensions;
  const values = yield* DimensionValues.DimensionValues;
  const dimension = yield* dimensions.create({ code, name: code });

  return {
    id: dimension.id,
    level: dimension.level,
    audit: dimension.audit,
    add: (
      value: string,
      input: Partial<DimensionValue.CreateInput> = {},
    ): ReturnType<typeof values.create> =>
      values.create({ dimensionId: dimension.id, code: value, name: value, ...input }),
  };
});

/** Every rule of stored dimensions, on one database. */
export const dimensionsSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesOn(database), { buildPerTest: true })(`dimensions, ${name}`, (it) => {
    it.effect("keeps a dimension, whose code is the tenant's alone", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const dimensions = yield* Dimensions.Dimensions;
        const { id, level, audit } = yield* newDimension("project");
        expect(level).toBe("line");
        yield* elsewhere(newDimension("project"));
        expect(yield* refusalOf(newDimension("project"))).toBe("AlreadyExists");
        yield* dimensions.update(id, { name: "Job", validTo: last });
        expect((yield* dimensions.get(id)).validTo).toEqual(last);
        expect(yield* refusalOf(dimensions.update(id, { name: "Late" }, audit.version))).toBe(
          "ConcurrencyConflict",
        );
        yield* dimensions.archive(id);
        expect(yield* refusalOf(newDimension("project"))).toBe("AlreadyExists");
      }).pipe(asTest),
    );

    it.effect("keeps the values of each dimension apart", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const dimensions = yield* Dimensions.Dimensions;
        const values = yield* DimensionValues.DimensionValues;
        const project = yield* newDimension("project");
        const centre = yield* newDimension("cost-centre");
        const tower = yield* project.add("Tower");
        const north = yield* project.add("North", { parentId: tower.id });
        yield* centre.add("Tower");
        expect(yield* refusalOf(project.add("TOWER"))).toBe("AlreadyExists");
        expect(yield* refusalOf(centre.add("South", { parentId: tower.id }))).toBe(
          "ValidationError",
        );
        const { items } = yield* values.find({ eq: { dimensionId: project.id } });
        expect(Array.map(items, ({ id, parentId }) => [id, parentId])).toEqual([
          [tower.id, Option.none()],
          [north.id, Option.some(tower.id)],
        ]);
        yield* dimensions.archive(centre.id);
        expect(yield* refusalOf(centre.add("South"))).toBe("ValidationError");
        expect(yield* refusalOf(elsewhere(project.add("South")))).toBe("ValidationError");
      }).pipe(asTest),
    );

    it.effect("keeps no value within itself, and archives none that another needs", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const values = yield* DimensionValues.DimensionValues;
        const project = yield* newDimension("project");
        const { id: top } = yield* project.add("Top");
        const { id: middle } = yield* project.add("Middle", { parentId: top });
        const { id: leaf } = yield* project.add("Leaf", { parentId: middle });
        const put = (id: typeof top, parentId: typeof top) =>
          values.update(id, { parentId: Option.some(parentId) });
        expect(yield* refusalOf(put(top, leaf))).toBe("dimensions.value-cycle");
        expect(yield* refusalOf(put(top, top))).toBe("dimensions.value-cycle");
        expect(yield* refusalOf(values.archive(middle))).toBe("dimensions.value-in-use");
        yield* values.archive(leaf);
        expect(Audit.isArchived(yield* values.archive(middle))).toBe(true);
      }).pipe(asTest),
    );

    it.effect("merges one value into another, and not back again", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const values = yield* DimensionValues.DimensionValues;
        const centre = yield* newDimension("cost-centre");
        const { id: shop } = yield* centre.add("Shop");
        const { id: retail } = yield* centre.add("Retail");
        const into = (id: typeof shop) => ({ validTo: last, replacedById: Option.some(id) });
        expect(yield* refusalOf(values.update(shop, { replacedById: Option.some(retail) }))).toBe(
          "dimensions.replaced-without-end",
        );
        yield* values.update(shop, into(retail));
        expect((yield* values.get(shop)).replacedById).toEqual(Option.some(retail));
        expect(yield* refusalOf(values.update(retail, into(shop)))).toBe(
          "dimensions.replacement-cycle",
        );
        expect(yield* refusalOf(values.archive(retail))).toBe("dimensions.value-in-use");
      }).pipe(asTest),
    );

    it.effect("gives a company's lines what its records and rules say", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const values = yield* DimensionValues.DimensionValues;
        const settings = yield* DimensionSettings.DimensionSettings;
        const defaults = yield* DimensionDefaults.DimensionDefaults;
        const centre = yield* newDimension("cost-centre");
        const project = yield* newDimension("project");
        const { id: top } = yield* centre.add("Top");
        const { id: shop } = yield* centre.add("Shop", { parentId: top });
        const { id: old } = yield* centre.add("Old");
        const { id: tower } = yield* project.add("Tower");
        yield* values.update(old, { validTo: last, replacedById: Option.some(shop) });
        const product = (entityId: string) => ({ entityKind: "Product", entityId });
        yield* defaults.set({ ...product("desk"), dimensions: { "cost-centre": tower } }).pipe(
          refusalOf,
          Effect.map((code) => {
            expect(code).toBe("dimensions.unknown-value");
          }),
        );
        yield* defaults.set({ ...product("desk"), dimensions: { "cost-centre": shop } });
        yield* defaults.set({ ...product("desk"), dimensions: { "cost-centre": old } });
        yield* settings.configure({ required: [{ dimension: "project" }] });
        yield* settings.configure({
          defaults: { project: tower },
          combinations: [
            {
              when: { dimension: "project", valueIds: [tower] },
              needs: { dimension: "cost-centre", valueIds: [top] },
            },
          ],
        });
        expect(yield* refusalOf(settings.configure({ defaults: { region: top } }))).toBe(
          "dimensions.unknown-dimension",
        );

        const resolve = LineDimensions.LineDimensions.use((lines) =>
          lines.resolve({
            documentType: NumberSequence.DocumentType.make("sales.order"),
            on: CalendarDate.CalendarDate.make("2026-07-01"),
            lines: [
              { id: "1", sources: { product: [product("lamp"), product("desk")] } },
              { id: "2" },
            ],
          }),
        );
        const { lines, problems } = yield* resolve;
        expect(Array.map(lines, ({ dimensions }) => dimensions)).toEqual([
          { "cost-centre": shop, project: tower },
          { project: tower },
        ]);
        expect(Array.map(problems, ({ lineId, code }) => [lineId, code])).toEqual([
          ["2", "dimensions.combination"],
        ]);
        const inOther = yield* resolve.pipe(Tenancy.withCompany(other));
        expect(inOther.problems).toEqual([]);
        expect(Array.map(inOther.lines, ({ dimensions }) => dimensions)).toEqual([{}, {}]);

        yield* defaults.set({ ...product("desk"), dimensions: {} });
        expect(yield* defaults.of([product("desk")])).toEqual([]);
      }).pipe(asTest),
    );

    it.effect("settles a document's lines, and leaves those alone that were before", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const { settle } = yield* DocumentDimensions.DocumentDimensions;
        const values = yield* DimensionValues.DimensionValues;
        const settings = yield* DimensionSettings.DimensionSettings;
        const centre = yield* newDimension("cost-centre");
        const { id: shop } = yield* centre.add("Shop");
        const { id: old } = yield* centre.add("Old");
        yield* settings.configure({
          required: [{ dimension: "cost-centre" }],
          defaults: { "cost-centre": shop },
        });
        yield* values.update(old, { validTo: last });
        const ended = { "cost-centre": old };
        const settleLines = (lines: DocumentDimensions.Request["lines"], companyId = own) =>
          settle({
            companyId,
            documentType: NumberSequence.DocumentType.make("sales.order"),
            on: CalendarDate.CalendarDate.make("2026-07-01"),
            lines,
          }).pipe(
            // Whoever asks is nobody that the host's policies know.
            Auth.System.provide("nobody"),
          );
        const kept = { id: "1", dimensions: ended, isSettled: true };

        expect(yield* settleLines([kept, { id: "2", dimensions: {} }])).toEqual([
          ended,
          { "cost-centre": shop },
        ]);
        expect(yield* refusalOf(settleLines([kept, { id: "2", dimensions: ended }]))).toBe(
          "dimensions.value-not-usable",
        );
        // Another company requires nothing, and gives nothing.
        expect(yield* settleLines([{ id: "1", dimensions: {} }], other)).toEqual([{}]);
      }).pipe(asTest),
    );

    it.effect("lets one of two changes through that would make a circle together", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const values = yield* DimensionValues.DimensionValues;
        const project = yield* newDimension("project");
        const { id: one } = yield* project.add("One");
        const { id: two } = yield* project.add("Two");
        const outcomes = yield* Effect.forEach(
          [
            [one, two],
            [two, one],
          ] as const,
          ([id, parentId]) => Effect.result(values.update(id, { parentId: Option.some(parentId) })),
          { concurrency: "unbounded" },
        ).pipe(TestClock.withLive);
        expect(
          Array.sort(
            Array.map(
              outcomes,
              Result.match({
                onSuccess: () => "updated",
                onFailure: (error) => ("code" in error ? error.code : error._tag),
              }),
            ),
            O.String,
          ),
        ).toEqual(["dimensions.value-cycle", "updated"]);
      }).pipe(asTest),
    );
  });
