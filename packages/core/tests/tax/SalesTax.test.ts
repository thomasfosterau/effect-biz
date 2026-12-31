/** Unit: what a quotation's tax comes to, with stand-ins for what is stored. */
import { it } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { describe, expect } from "vite-plus/test";
import * as Authorization from "../../src/Authorization.ts";
import * as BizError from "../../src/BizError.ts";
import * as Company from "../../src/Company.ts";
import * as Party from "../../src/party/Party.ts";
import * as Profile from "../../src/party/Profile.ts";
import * as Profiles from "../../src/party/Profiles.ts";
import * as Line from "../../src/sales/Line.ts";
import * as TaxEstimates from "../../src/sales/TaxEstimates.ts";
import * as SalesTax from "../../src/tax/SalesTax.ts";
import type * as Settings from "../../src/tax/Settings.ts";
import * as TaxCodes from "../../src/tax/TaxCodes.ts";
import * as Taxes from "../../src/tax/Taxes.ts";
import * as TaxSettings from "../../src/tax/TaxSettings.ts";
import * as Tenancy from "../../src/Tenancy.ts";
import { AUD, company, day, money, show, tenant } from "../catalogue/fixtures.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import { sampleOf } from "../provider.fixtures.ts";
import { codeId, codeOf, settingsOf } from "./fixtures.ts";

const partyId = (index: number) =>
  Party.PartyId.make(`0190a6e4-1c2d-7abc-8def-00000000002${index}`);
const [local, exporter, hidden] = [partyId(1), partyId(2), partyId(3)];

/** Codes for sales at 10%, for exports and for purchases. */
const codes = [
  codeOf(1),
  codeOf(2, { kind: "zero-rated", rates: [] }),
  codeOf(3, { use: "purchases" }),
];

const everything: ReadonlyArray<Settings.Rule> = [
  { use: "sales", taxCodeId: codeId(1) },
  { use: "sales", treatment: "export", taxCodeId: codeId(2) },
];

const profiles = Layer.mock(Profiles.Profiles)({
  getCustomerProfile: Effect.fnUntraced(function* (_, id) {
    if (id === hidden)
      return yield* new BizError.Forbidden({ action: "customer-profile:read", resource: id });
    if (id !== exporter) return yield* new BizError.NotFound({ entity: "CustomerProfile", id });
    const profile = yield* sampleOf(Profile.CustomerProfile);

    return new Profile.CustomerProfile({
      ...fieldsOf(profile),
      taxTreatment: Option.some("export"),
    });
  }),
});

/** Runs a case for a company whose settings have these rules. */
const ruledBy =
  (rules: ReadonlyArray<Settings.Rule>) =>
  <A, E>(
    self: Effect.Effect<A, E, Taxes.Taxes | TaxEstimates.TaxEstimates | Tenancy.TenantContext>,
  ) => {
    const stored = Layer.mergeAll(
      Layer.mock(TaxCodes.TaxCodes)({
        find: () => Effect.succeed({ items: codes, nextCursor: Option.none() }),
      }),
      Layer.mock(TaxSettings.TaxSettings)({
        get: Effect.succeedSome(settingsOf({ rules, basis: "line" })),
      }),
      Layer.mock(Company.CompanyRepository)({ get: () => sampleOf(Company.Company) }),
    );
    const services = SalesTax.layer.pipe(
      Layer.provideMerge(Taxes.layer.pipe(Layer.provide(stored))),
      Layer.provide(profiles),
    );
    return Effect.scoped(
      Effect.flatMap(Layer.build(services), (context) => Effect.provideContext(self, context)),
    ).pipe(Tenancy.withTenant(tenant));
  };

const lineId = Line.LineId.make("0190a6e4-1c2d-7abc-8def-0000000000e1");

const estimate = (customerId: Party.PartyId, on = "2026-06-30") =>
  TaxEstimates.TaxEstimates.use((taxes) =>
    taxes.estimate({
      companyId: company,
      customerId,
      shipTo: Option.none(),
      currency: AUD,
      isTaxInclusive: true,
      on: day(on),
      lines: [{ id: lineId, taxCategory: Option.some("books"), amount: money("110") }],
    }),
  ).pipe(Effect.map(Option.flatMap(HashMap.get(lineId))), Effect.map(Option.map(show)));

describe("the tax on a quotation", () => {
  it.effect("is by the company's rules, for the customer's treatment", () =>
    Effect.gen(function* () {
      expect(yield* estimate(local)).toEqual(Option.some("10 AUD"));
      expect(yield* estimate(exporter)).toEqual(Option.some("0 AUD"));
    }).pipe(ruledBy(everything)),
  );

  it.effect("has no estimate before the company has a code or a rate for it", () =>
    Effect.gen(function* () {
      expect(yield* estimate(local, "2000-06-30").pipe(ruledBy(everything))).toEqual(Option.none());
      expect(yield* estimate(local).pipe(ruledBy([]))).toEqual(Option.none());
    }),
  );

  it.effect("fails when the host lets it read no profiles, rather than guess", () =>
    Effect.gen(function* () {
      expect((yield* Effect.flip(estimate(hidden)))._tag).toBe("Unavailable");
    }).pipe(ruledBy(everything)),
  );
});

const asCaller = <A, E, R>(self: Effect.Effect<A, E, R>) =>
  self.pipe(Authorization.withActor(), Auth.System.provide("test"));

describe("the tax on any document", () => {
  const calculate = (use: "sales" | "purchases", taxCodeId?: ReturnType<typeof codeId>) =>
    Taxes.Taxes.use((taxes) =>
      taxes.calculate({
        use,
        on: day("2026-06-30"),
        currency: AUD,
        isTaxInclusive: false,
        lines: [{ id: "a", amount: money("100"), ...(taxCodeId !== undefined && { taxCodeId }) }],
      }),
    ).pipe(
      Effect.map(({ codes: taxed }) => Array.map(taxed, ({ code, tax }) => `${code} ${show(tax)}`)),
      Effect.catchTag("BusinessRuleViolation", ({ code }) => Effect.succeed(code)),
      Tenancy.withCompany(company),
    );

  it.effect("is by the code that a line names, when it is the company's for that use", () =>
    Effect.gen(function* () {
      expect(yield* calculate("sales")).toEqual(["T1 10 AUD"]);
      expect(yield* calculate("sales", codeId(2))).toEqual(["T2 0 AUD"]);
      expect(yield* calculate("sales", codeId(3))).toBe("tax.unknown-code");
      expect(yield* calculate("purchases")).toBe("tax.no-code");
    }).pipe(asCaller, ruledBy(everything)),
  );
});
