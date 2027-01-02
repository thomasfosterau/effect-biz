import * as Auth from "@thomasfosterau/effect-auth";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Country from "@thomasfosterau/effect-biz/Country";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as PayCalendars from "@thomasfosterau/effect-biz/payroll/PayCalendars";
import type * as PayItem from "@thomasfosterau/effect-biz/payroll/PayItem";
import * as PayItems from "@thomasfosterau/effect-biz/payroll/PayItems";
import * as PaySetups from "@thomasfosterau/effect-biz/payroll/PaySetups";
import * as PayrollRules from "@thomasfosterau/effect-biz/payroll/PayrollRules";
import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { AUD, day, percent } from "../catalogue/fixtures.ts";

/** A country of the tests' own. */
export const EXAMPLIA = Country.CountryCode.make("XK");

/** A share of an amount, rounded to the cent. */
const shareOf = (base: Money.Money, rate: Percentage.Percentage) =>
  Money.round(Money.multiply(base, Percentage.toFactor(rate)), Money.halfEven(base.currency));

/** Rules that withhold a fifth, tell two allowances apart, and count a bonus towards a pension from 2027. */
export const rules: PayrollRules.Rules = {
  country: EXAMPLIA,
  categories: [
    { kind: "allowance", code: "travel", name: "Travel" },
    { kind: "allowance", code: "tools", name: "Tools" },
  ],
  treatmentOf: ({ kind, category }, paidOn) =>
    kind === "allowance"
      ? Option.map(category, (code) => ({
          isTaxable: code !== "travel",
          isPensionable: false,
          reporting: Option.some({ category: "allowances", code: Option.some(code) }),
        }))
      : Option.some({
          isTaxable: !Array.contains<PayItem.Kind>(
            ["reimbursement", "deduction", "employer-contribution"],
            kind,
          ),
          isPensionable:
            kind === "ordinary-earnings" || (kind === "bonus" && paidOn >= day("2027-01-01")),
          reporting: Option.none(),
        }),
  financialYearOf: (on) => ({
    from: day(`${CalendarDate.year(on)}-01-01`),
    to: day(`${CalendarDate.year(on)}-12-31`),
  }),
  withhold: ({ taxable }) =>
    Result.succeed([
      {
        code: "income-tax",
        amount: shareOf(taxable, percent("20")),
        explanation: "20% of what is taxed",
      },
    ]),
  contribute: ({ pensionable }) =>
    Result.succeed([
      {
        code: "pension",
        amount: shareOf(pensionable, percent("12")),
        explanation: "12% of what is pensionable",
      },
    ]),
};

/** Ana does everything; Lee does nothing. */
export const authorizer = Layer.orDie(
  Auth.Authorizer.Authorizer.layer({
    policies: [
      Auth.Policy.permit({
        id: "ana-manages",
        principal: Auth.Policy.eq(Auth.Entity.ref("User", "ana")),
      }),
    ],
    model: Authorization.model({
      principals: ["User"],
      catalogues: [PayCalendars.actions, PayItems.actions, PaySetups.actions],
    }),
  }),
);

const companyOf = (id: Tenancy.CompanyId) =>
  new Company.Company({
    id,
    legalName: "Examplia Pty Ltd",
    tradingName: Option.none(),
    registrations: [],
    baseCurrency: AUD,
    country: EXAMPLIA,
    locale: "en-AU",
    timeZone: "Australia/Sydney",
    fiscalYearStart: new Company.FiscalYearStart({ month: 1, day: 1 }),
    rounding: new Rounding.RoundingPolicy({ mode: "half-even", scale: 2 }),
    audit: new Audit.AuditFields({
      createdAt: DateTime.makeUnsafe(0),
      createdBy: "test",
      updatedAt: DateTime.makeUnsafe(0),
      updatedBy: "test",
      version: 1,
      archivedAt: Option.none(),
    }),
  });

/** Every company there could be, each in {@link EXAMPLIA} and paying in dollars. */
export const companies = Layer.effect(
  Company.CompanyRepository,
  Effect.map(Company.CompanyRepository, (repository) => ({
    ...repository,
    get: (id: Tenancy.CompanyId) => Effect.sync(() => companyOf(id)),
  })),
).pipe(Layer.provide(Company.layerMemory));
