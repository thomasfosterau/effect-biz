import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import * as SqlOutbox from "@thomasfosterau/effect-biz/sql/SqlOutbox";
import * as Settings from "@thomasfosterau/effect-biz/tax/Settings";
import * as TaxCode from "@thomasfosterau/effect-biz/tax/TaxCode";
import * as TaxCodes from "@thomasfosterau/effect-biz/tax/TaxCodes";
import * as TaxSettings from "@thomasfosterau/effect-biz/tax/TaxSettings";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Result from "effect/Result";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import * as Tax from "../../src/tax/Tax.ts";
import { day, percent } from "../../../core/tests/catalogue/fixtures.ts";
import type { Database, On } from "../databases.ts";

const servicesOn = <E>(database: Layer.Layer<Database, E>) =>
  Tax.layer.pipe(
    Layer.provide([
      EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer())),
      Authorization.layerPermissive,
    ]),
    Layer.provide(Layer.effectDiscard(Effect.orDie(Migrator.run([Foundation.module, Tax.module])))),
    Layer.provideMerge(Layer.merge(database, Id.layerSequential)),
  );

const company = Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0000000000c1");
const other = Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0000000000c2");

const inCompany = <A, E, R>(self: Effect.Effect<A, E, R>) =>
  self.pipe(
    Authorization.withActor(),
    Auth.System.provide("test"),
    Tenancy.withCompany(company),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
  );

const since2000 = { from: day("2000-07-01"), percentage: percent("10") };

const gst: TaxCode.CreateInput = {
  code: "GST",
  name: "GST on sales",
  use: "sales",
  kind: "taxable",
  rates: [since2000],
};

const refusalOf = <A, R>(
  self: Effect.Effect<A, { readonly _tag: string; readonly code?: string }, R>,
) => Effect.map(Effect.flip(self), ({ _tag, code }) => code ?? _tag);

/** Every rule of stored tax codes and settings, on one database. */
export const taxSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesOn(database), { buildPerTest: true })(`tax, ${name}`, (it) => {
    it.effect("keeps a code with its rates, and each company's apart", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const codes = yield* TaxCodes.TaxCodes;
        const { id, audit } = yield* codes.create(gst);
        yield* codes.create(gst).pipe(Tenancy.withCompany(other));
        expect(yield* refusalOf(codes.create({ ...gst, code: "gst" }))).toBe("AlreadyExists");
        const rates = [{ from: day("2030-07-01"), percentage: percent("12.5") }, since2000];
        yield* codes.update(id, { rates });
        const stored = yield* codes.get(id);
        expect(yield* Effect.fromResult(TaxCode.rateOn(stored, day("2030-06-30")))).toEqual(
          percent("10"),
        );
        expect(yield* Effect.fromResult(TaxCode.rateOn(stored, day("2030-07-01")))).toEqual(
          percent("12.5"),
        );
        expect(yield* refusalOf(codes.update(id, { rates: [] }))).toBe("tax.rates-of-kind");
        expect(yield* refusalOf(codes.update(id, { name: "Late" }, audit.version))).toBe(
          "ConcurrencyConflict",
        );
        const { items } = yield* codes.find({ eq: { companyId: company, use: "sales" } });
        expect(Array.map(items, (each) => each.id)).toEqual([id]);
      }).pipe(inCompany),
    );

    it.effect("keeps a company's rules, and the codes that they give", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const codes = yield* TaxCodes.TaxCodes;
        const settings = yield* TaxSettings.TaxSettings;
        expect(yield* settings.get).toEqual(Option.none());
        const { id } = yield* codes.create(gst);
        const rules: ReadonlyArray<Settings.Rule> = [{ use: "sales", taxCodeId: id }];
        const first = yield* settings.configure({ rules });
        expect(first.basis).toBe("document");
        const { id: same } = yield* settings.configure({ basis: "line" });
        expect(same).toBe(first.id);
        expect(Option.map(yield* settings.get, (each) => [each.basis, each.rules])).toEqual(
          Option.some(["line", rules]),
        );
        expect(yield* settings.get.pipe(Tenancy.withCompany(other))).toEqual(Option.none());
        expect(
          yield* refusalOf(settings.configure({ rules }).pipe(Tenancy.withCompany(other))),
        ).toBe("tax.unknown-code");
        expect(yield* refusalOf(codes.archive(id))).toBe("tax.code-in-use");
        yield* settings.configure({ rules: [] });
        expect(Audit.isArchived(yield* codes.archive(id))).toBe(true);
        expect(yield* refusalOf(settings.configure({ rules }))).toBe("tax.unknown-code");
      }).pipe(inCompany),
    );

    it.effect("keeps one of each, however many ask at once", (ctx) =>
      Effect.gen(function* () {
        yield* guard(ctx);
        const codes = yield* TaxCodes.TaxCodes;
        const settings = yield* TaxSettings.TaxSettings;
        const outcomes = yield* Effect.forEach(
          ["GST", "Gst", "gst"],
          (code) => Effect.result(codes.create({ ...gst, code })),
          { concurrency: "unbounded" },
        ).pipe(TestClock.withLive);
        expect(
          Array.sort(
            Array.map(
              outcomes,
              Result.match({ onSuccess: () => "Created", onFailure: ({ _tag }) => _tag }),
            ),
            O.String,
          ),
        ).toEqual(["AlreadyExists", "AlreadyExists", "Created"]);
        const bases: ReadonlyArray<Settings.Basis> = ["line", "document", "line"];
        const configured = yield* Effect.forEach(bases, (basis) => settings.configure({ basis }), {
          concurrency: "unbounded",
        }).pipe(TestClock.withLive);
        expect(Array.dedupe(Array.map(configured, ({ id }) => id))).toHaveLength(1);
      }).pipe(inCompany),
    );
  });
