/** Unit: where a routing's work may be done, and what an hour of it costs. */
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as DateTime from "effect/DateTime";
import { describe, expect } from "vite-plus/test";
import * as Audit from "../../src/Audit.ts";
import * as Product from "../../src/catalogue/Product.ts";
import * as Unit from "../../src/catalogue/Unit.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as Rules from "../../src/manufacturing/internal/routing.ts";
import * as Routing from "../../src/manufacturing/Routing.ts";
import * as WorkCentre from "../../src/manufacturing/WorkCentre.ts";
import * as Tenancy from "../../src/Tenancy.ts";
import { AUD, company, decimal, money, quantity, show, unit } from "../catalogue/fixtures.ts";
import * as Currency from "../../src/Currency.ts";
import { sampleOf } from "../provider.fixtures.ts";

const saw = WorkCentre.WorkCentreId.make("0190a6e4-1c2d-7abc-8def-0000000000d1");

const step = (code: string): Routing.Operation => ({
  code,
  workCentreId: saw,
  setupMinutes: decimal("0"),
  runMinutes: decimal("1"),
  queueMinutes: decimal("0"),
  moveMinutes: decimal("0"),
  instructions: Option.none(),
});

describe("a routing", () => {
  it.effect.each<readonly [string, Partial<WorkCentre.WorkCentre>, string]>([
    ["at an active work centre", {}, "Accepted"],
    [
      "at another company's",
      { companyId: Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0000000000c2") },
      "manufacturing.work-centre",
    ],
    [
      "at one that nobody has",
      { id: WorkCentre.WorkCentreId.make("0190a6e4-1c2d-7abc-8def-0000000000d2") },
      "manufacturing.work-centre",
    ],
  ])("is checked for work %s", ([, changes, expected]) =>
    Effect.gen(function* () {
      const product = yield* sampleOf(Product.Product);
      const table = new Product.Product({
        ...fieldsOf(product),
        kind: "stocked",
        baseUnit: unit("EA"),
        packs: [],
        isManufacturable: true,
      });
      const sample = yield* sampleOf(WorkCentre.WorkCentre);
      const centre = new WorkCentre.WorkCentre({
        ...fieldsOf(sample),
        id: saw,
        companyId: company,
        audit: new Audit.AuditFields({ ...fieldsOf(sample.audit), archivedAt: Option.none() }),
        ...changes,
      });
      const routing = new Routing.Routing({
        ...fieldsOf(yield* sampleOf(Routing.Routing)),
        companyId: company,
        quantity: quantity("1"),
        operations: [step("CUT"), step("SAND")],
      });
      const check = (one: WorkCentre.WorkCentre) =>
        Result.match(
          Rules.checkRouting(routing, HashMap.make([routing.variantId, table]), Unit.unitsOf([]), [
            one,
          ]),
          {
            onFailure: (error) => ("code" in error ? error.code : error._tag),
            onSuccess: () => "Accepted",
          },
        );
      expect(check(centre)).toBe(expected);
      const archived = new Audit.AuditFields({
        ...fieldsOf(centre.audit),
        archivedAt: Option.some(DateTime.makeUnsafe(0)),
      });
      expect(check(new WorkCentre.WorkCentre({ ...fieldsOf(centre), audit: archived }))).toBe(
        "manufacturing.work-centre",
      );
    }),
  );

  it("names each of its operations once", () => {
    const isOperations = Schema.is(Routing.Operations);
    const codes = (...given: ReadonlyArray<string>) =>
      given.map((code) => ({ code, workCentreId: saw }));
    expect([isOperations(codes("CUT", "SAND")), isOperations(codes("CUT", "CUT"))]).toEqual([
      true,
      false,
    ]);
  });
});

describe("what an hour costs", () => {
  const books = { baseCurrency: AUD };

  it("keeps the rates that were not given, and is nothing where there are none", () => {
    const rates = Result.flatMap(Rules.ratesWith(books, { labour: money("45") }), (before) =>
      Rules.ratesWith(books, { machine: money("12.5") }, before),
    );
    expect(
      Result.map(rates, ({ labour, machine, overhead }) => [labour, machine, overhead].map(show)),
    ).toEqual(Result.succeed(["45 AUD", "12.5 AUD", "0 AUD"]));
  });

  it("is in the currency of the company's books", () => {
    const given = Rules.ratesWith(books, { overhead: money("1", Currency.make("USD")) });
    expect(Result.isFailure(given) && given.failure.code).toBe("manufacturing.currency");
  });
});
