/** Unit: which bill is in effect on a day, what the catalogue can make, and the days a bill may have. */
import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect } from "vite-plus/test";
import type * as BizError from "../../src/BizError.ts";
import * as Product from "../../src/catalogue/Product.ts";
import * as Unit from "../../src/catalogue/Unit.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as Rules from "../../src/manufacturing/internal/rules.ts";
import * as BillOfMaterials from "../../src/manufacturing/BillOfMaterials.ts";
import { day, percent, quantity, unit } from "../catalogue/fixtures.ts";
import { sampleOf } from "../provider.fixtures.ts";

const variant = (last: string) =>
  Product.VariantId.make(`0190a6e4-1c2d-7abc-8def-0000000000${last}`);

const table = variant("01");
const leg = variant("02");
const glue = variant("03");
const offcut = variant("04");
const set = variant("05");
const stranger = variant("06");

const component = (
  variantId: Product.VariantId,
  amount = quantity("1"),
  alternates: BillOfMaterials.Component["alternates"] = [],
): BillOfMaterials.Component => ({
  id: BillOfMaterials.ComponentId.make("0190a6e4-1c2d-7abc-8def-0000000000aa"),
  variantId,
  quantity: amount,
  scrap: percent("0"),
  isOptional: false,
  alternates,
  operation: Option.none(),
});

/** A bill, of a table made from a leg unless it is given something else. */
const billWith = (changes: Partial<BillOfMaterials.BillOfMaterials>) =>
  Effect.map(
    sampleOf(BillOfMaterials.BillOfMaterials),
    (sample) =>
      new BillOfMaterials.BillOfMaterials({
        ...fieldsOf(sample),
        variantId: table,
        quantity: quantity("1"),
        components: [component(leg)],
        byProducts: [],
        ...changes,
      }),
  );

const codeOf = <A>(
  result: Result.Result<A, BizError.NotFound | BizError.BusinessRuleViolation>,
): string =>
  Result.match(result, {
    onSuccess: () => "Accepted",
    onFailure: (error) => ("code" in error ? error.code : `${error._tag}: ${error.entity}`),
  });

describe("the bill in effect", () => {
  const activeFrom = (revision: number, from: string, until?: string) =>
    billWith({
      revision,
      status: "active",
      validFrom: Option.some(day(from)),
      validUntil: Option.map(Option.fromUndefinedOr(until), day),
    });

  it.effect.each([
    ["none before the first", "2026-06-30", Option.none()],
    ["the first from its first day", "2026-07-01", Option.some(1)],
    ["the one that started since", "2026-08-01", Option.some(3)],
    ["that one on its last day", "2026-08-31", Option.some(3)],
    ["the one before again after it", "2026-09-01", Option.some(1)],
    ["the latest revision of two that start together", "2026-10-01", Option.some(5)],
  ] as const)("is %s", ([, on, expected]) =>
    Effect.gen(function* () {
      const bills = yield* Effect.all(
        [
          activeFrom(5, "2026-10-01"),
          activeFrom(1, "2026-07-01"),
          activeFrom(3, "2026-08-01", "2026-08-31"),
          activeFrom(4, "2026-10-01"),
          billWith({ revision: 6, status: "draft", validFrom: Option.none() }),
          billWith({ revision: 2, status: "obsolete", validFrom: Option.some(day("2026-08-15")) }),
        ],
        { concurrency: 1 },
      );
      expect(
        Option.map(BillOfMaterials.inEffect(bills, day(on)), ({ revision }) => revision),
      ).toEqual(expected);
    }),
  );
});

describe("whether a bill is used on a day or later", () => {
  it.effect.each([
    ["to its last day", "active", "2026-06-30", Option.some("2026-06-30"), true],
    ["not after it", "active", "2026-06-30", Option.some("2026-07-01"), false],
    ["with no last day", "active", undefined, Option.some("2026-07-01"), true],
    ["for good, with no last day", "active", undefined, Option.none(), true],
    ["not for good, with one", "active", "2026-06-30", Option.none(), false],
    ["not once it is retired", "obsolete", undefined, Option.some("2026-06-01"), false],
  ] as const)("is so %s", ([, status, until, from, expected]) =>
    Effect.gen(function* () {
      const bill = yield* billWith({
        status,
        validFrom: Option.some(day("2026-01-01")),
        validUntil: Option.map(Option.fromUndefinedOr(until), day),
      });
      expect(Rules.isStillUsed(bill, Option.map(from, day))).toBe(expected);
    }),
  );
});

describe("the next revision", () => {
  it.effect("says all that the one before does, but its days", () =>
    Effect.gen(function* () {
      const bill = yield* billWith({
        status: "obsolete",
        validFrom: Option.some(day("2026-01-01")),
        validUntil: Option.some(day("2026-06-30")),
        note: Option.some("Thicker legs"),
      });
      const { id } = yield* sampleOf(BillOfMaterials.BillOfMaterials);
      const { next } = Rules.decide.revised(bill, {
        id,
        revision: bill.revision + 1,
        audit: bill.audit,
      });
      expect([next.status, next.validFrom, next.validUntil]).toEqual([
        "draft",
        Option.none(),
        Option.none(),
      ]);
      expect([next.components, next.note]).toEqual([bill.components, bill.note]);
    }),
  );
});

describe("the components of a command", () => {
  const some = { amount: "1", unit: "EA" };
  const id = "0190a6e4-1c2d-7abc-8def-0000000000aa";

  it.each([
    ["are parts, each with an id of its own or none yet", [{ id }, {}, {}], true],
    ["never share an id", [{ id }, { id }], false],
    ["never use none of something", [{ quantity: { amount: "0", unit: "EA" } }], false],
    ["never name a variant in its own place", [{ alternates: [leg] }], false],
    ["never name an alternate twice", [{ alternates: [glue, glue] }], false],
    ["may name several alternates", [{ alternates: [glue, offcut] }], true],
  ] as const)("%s", (_name, components, expected) => {
    const given = Array.map(components, (each) => ({
      variantId: leg,
      quantity: some,
      ...each,
      ...("alternates" in each && {
        alternates: Array.map(each.alternates, (variantId) => ({ variantId, quantity: some })),
      }),
    }));
    expect(Option.isSome(Schema.decodeUnknownOption(BillOfMaterials.Components)(given))).toBe(
      expected,
    );
  });
});

describe("what a bill may say", () => {
  const productOf = (changes: Partial<Product.Product>) =>
    Effect.map(
      sampleOf(Product.Product),
      (sample) =>
        new Product.Product({
          ...fieldsOf(sample),
          kind: "stocked",
          isManufacturable: false,
          baseUnit: unit("EA"),
          packs: [],
          ...changes,
        }),
    );
  const catalogue = Effect.map(
    Effect.all(
      [
        productOf({ isManufacturable: true }),
        productOf({}),
        productOf({ baseUnit: unit("LTR") }),
        productOf({ baseUnit: unit("KGM") }),
        productOf({ kind: "kit", isManufacturable: true }),
      ],
      { concurrency: 1 },
    ),
    (products) => HashMap.fromIterable(Array.zip([table, leg, glue, offcut, set], products)),
  );
  const offcuts = (share: string): BillOfMaterials.ByProduct => ({
    variantId: offcut,
    quantity: quantity("1", "KGM"),
    costShare: percent(share),
  });

  it.effect.each<readonly [string, Partial<BillOfMaterials.BillOfMaterials>, string]>([
    [
      "parts in units that their products convert, which share all of the cost",
      {
        components: [component(leg, quantity("4")), component(glue, quantity("250", "MLT"))],
        byProducts: [offcuts("60"), offcuts("40")],
      },
      "Accepted",
    ],
    [
      "something the business does not make",
      { variantId: leg, components: [] },
      "manufacturing.not-manufacturable",
    ],
    ["a kit", { variantId: set }, "manufacturing.not-manufacturable"],
    ["a kit as a part", { components: [component(set)] }, "manufacturing.kit"],
    [
      "a kit in place of a part",
      {
        components: [component(leg, quantity("1"), [{ variantId: set, quantity: quantity("1") }])],
      },
      "manufacturing.kit",
    ],
    [
      "a part in a unit of something else",
      { components: [component(glue)] },
      "catalogue.undefined-conversion",
    ],
    ["a unit nobody has", { quantity: quantity("1", "ZZZ") }, "catalogue.unknown-unit"],
    [
      "a part that is not in the catalogue",
      { components: [component(stranger)] },
      "NotFound: Variant",
    ],
    ["itself as a part", { components: [component(table)] }, "manufacturing.cycle"],
    [
      "itself in place of a part",
      {
        components: [
          component(leg, quantity("1"), [{ variantId: table, quantity: quantity("1") }]),
        ],
      },
      "manufacturing.cycle",
    ],
    [
      "by-products that bear more than all of the cost",
      { byProducts: [offcuts("60"), offcuts("40.1")] },
      "manufacturing.cost-shares",
    ],
  ])("is checked for %s", ([, changes, expected]) =>
    Effect.gen(function* () {
      expect(
        codeOf(Rules.check(yield* billWith(changes), yield* catalogue, Unit.unitsOf([]))),
      ).toBe(expected);
    }),
  );
});

describe("putting a bill into effect", () => {
  it.effect.each([
    ["for one day", {}, "2026-07-01", "Accepted"],
    ["until a day before it starts", {}, "2026-06-30", "manufacturing.days"],
    [
      "with nothing to make it from",
      { components: [] },
      "2026-07-01",
      "manufacturing.no-components",
    ],
  ] as const)("is decided %s", ([, changes, until, expected]) =>
    Effect.gen(function* () {
      expect(
        codeOf(
          Rules.decide.activated(
            yield* billWith(changes),
            day("2026-07-01"),
            Option.some(day(until)),
          ),
        ),
      ).toBe(expected);
    }),
  );
});
