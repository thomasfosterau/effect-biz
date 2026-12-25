/** Unit: the rate of a day, and which code a line gets. */
import { it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { describe, expect } from "vite-plus/test";
import * as Audit from "../../src/Audit.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as Settings from "../../src/tax/Settings.ts";
import * as TaxCode from "../../src/tax/TaxCode.ts";
import { day, percent } from "../catalogue/fixtures.ts";
import { audit } from "../fixtures.ts";
import { codeId, codeOf } from "./fixtures.ts";

const refusalOf = <A>(result: Result.Result<A, { readonly code: string }>) =>
  Result.match(result, { onSuccess: () => "allowed", onFailure: ({ code }) => code });

describe("the rate of a code", () => {
  const changing = codeOf(1, {
    // Out of order, as a client may send them.
    rates: [
      { from: day("2010-01-01"), percentage: percent("17.5") },
      { from: day("2008-12-01"), percentage: percent("15") },
      { from: day("2011-01-04"), percentage: percent("20") },
    ],
  });

  it.effect.each([
    ["2008-12-01", "15"],
    ["2009-12-31", "15"],
    ["2010-01-01", "17.5"],
    ["2026-06-30", "20"],
  ] as const)("on %s is %s%%", ([on, rate]) =>
    Effect.gen(function* () {
      expect(yield* Effect.fromResult(TaxCode.rateOn(changing, day(on)))).toEqual(percent(rate));
    }),
  );

  it("is none before the first, and always nothing for what has no tax", () => {
    const early = day("2008-11-30");
    expect(refusalOf(TaxCode.rateOn(changing, early))).toBe("tax.no-rate");
    expect(TaxCode.rateOn(codeOf(2, { kind: "zero-rated", rates: [] }), early)).toEqual(
      Result.succeed(percent("0")),
    );
  });

  it.each([
    ["taxable", changing.rates, "allowed"],
    ["taxable", [], "tax.rates-of-kind"],
    ["exempt", changing.rates, "tax.rates-of-kind"],
    ["exempt", [], "allowed"],
  ] as const)("a %s code with rates %j", (kind, rates, expected) => {
    expect(refusalOf(TaxCode.checkRates({ kind, rates }))).toBe(expected);
  });
});

describe("the code of a line", () => {
  const rules: ReadonlyArray<Settings.Rule> = [
    { use: "sales", taxCodeId: codeId(1) },
    { use: "sales", category: "food", taxCodeId: codeId(2) },
    { use: "sales", treatment: "export", taxCodeId: codeId(3) },
    { use: "sales", category: "food", treatment: "export", taxCodeId: codeId(4) },
    { use: "purchases", category: "food", taxCodeId: codeId(5) },
  ];

  it.each([
    ["sales", undefined, undefined, 1],
    ["sales", "books", "local", 1],
    ["sales", "food", undefined, 2],
    ["sales", "books", "export", 3],
    ["sales", "food", "export", 4],
    ["purchases", "food", "export", 5],
    ["purchases", "books", undefined, undefined],
  ] as const)("for %s of %s to %s is %s", (use, category, treatment, expected) => {
    const facts = {
      use,
      category: Option.fromUndefinedOr(category),
      treatment: Option.fromUndefinedOr(treatment),
    };
    expect(Settings.codeFor(rules, facts)).toEqual(
      Option.map(Option.fromUndefinedOr(expected), codeId),
    );
  });

  const archived = new Audit.AuditFields({
    ...fieldsOf(audit),
    archivedAt: Option.some(DateTime.makeUnsafe(0)),
  });
  const codes = [codeOf(1), codeOf(2, { use: "purchases" }), codeOf(3, { audit: archived })];

  it.each<[string, ReadonlyArray<Settings.Rule>, string]>([
    ["one the company has", [{ use: "sales", taxCodeId: codeId(1) }], "allowed"],
    ["one it has not", [{ use: "sales", taxCodeId: codeId(4) }], "tax.unknown-code"],
    ["one for purchases", [{ use: "sales", taxCodeId: codeId(2) }], "tax.unknown-code"],
    ["an archived one", [{ use: "sales", taxCodeId: codeId(3) }], "tax.unknown-code"],
    [
      "two for the same lines",
      [
        { use: "sales", category: "food", taxCodeId: codeId(1) },
        { use: "sales", category: "food", taxCodeId: codeId(1) },
      ],
      "tax.duplicate-rule",
    ],
  ])("a rule may give %s: %j", (_name, given, expected) => {
    expect(refusalOf(Settings.checkRules(given, codes))).toBe(expected);
  });
});
