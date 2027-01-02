/** The company the suites create, and `Company` as a contract's subject. */
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Identifier from "@thomasfosterau/effect-biz/Identifier";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Struct from "effect/Struct";

/** What a company is created from. */
export const input: Company.CreateInput = {
  legalName: "Example Pty Ltd",
  tradingName: Option.some("Example"),
  registrations: [new Identifier.Identifier({ scheme: "AU.ABN", value: "51824753556" })],
  baseCurrency: Currency.make("AUD"),
  country: Company.CountryCode.make("AU"),
  locale: "en-AU",
  timeZone: "Australia/Sydney",
  fiscalYearStart: new Company.FiscalYearStart({ month: 7, day: 1 }),
  rounding: new Rounding.RoundingPolicy({ mode: "half-even", scale: 2 }),
};

/** Companies, as core's contracts take a repository. */
export const subject = {
  repository: Effect.service(Company.CompanyRepository),
  make: Effect.gen(function* () {
    const id = yield* Id.generate(Tenancy.CompanyId);

    return new Company.Company({ ...input, id, audit: yield* Audit.created });
  }),
  change: (company: Company.Company) =>
    new Company.Company({ ...Struct.omit(company, ["legalName"]), legalName: "Renamed Pty Ltd" }),
};
