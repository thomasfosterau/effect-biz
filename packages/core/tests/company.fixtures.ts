/** Companies, and who acts for them: what the suites of several modules begin with. */
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Country from "@thomasfosterau/effect-biz/Country";
import * as Identifier from "@thomasfosterau/effect-biz/Identifier";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { AUD, tenant } from "./catalogue/fixtures.ts";

/** Documents that a company numbers, each with its prefix. */
export type Numbered = ReadonlyArray<readonly [string, NumberSequence.DocumentType]>;

/** Runs an effect as a user, for the tenant. */
export const asIn =
  (user: string, companyId: Tenancy.CompanyId) =>
  <A, E, R>(self: Effect.Effect<A, E, R>) =>
    self.pipe(
      Authorization.withActor(),
      Auth.Authorizer.CurrentPrincipal.provide(Auth.Entity.ref("User", user)),
      Tenancy.withCompany(companyId),
      Tenancy.withTenant(tenant),
    );

const pattern = (prefix: string) => NumberSequence.Pattern.make(`${prefix}-{#}`);

/** A company that numbers its documents. */
const newCompany = Effect.fnUntraced(function* (documents: Numbered) {
  const { id } = yield* Company.create({
    legalName: "Example Pty Ltd",
    tradingName: Option.none(),
    registrations: [],
    baseCurrency: AUD,
    country: Country.CountryCode.make("AU"),
    locale: "en-AU",
    timeZone: "Australia/Sydney",
    fiscalYearStart: new Company.FiscalYearStart({ month: 7, day: 1 }),
    rounding: new Rounding.RoundingPolicy({ mode: "half-from-zero", scale: 2 }),
  }).pipe(Effect.provideService(Identifier.IdentifierSchemes, Identifier.makeSchemes([])));
  yield* Effect.forEach(
    documents,
    ([prefix, documentType]) =>
      NumberSequence.define({ companyId: id, documentType, pattern: pattern(prefix) }),
    { concurrency: 1, discard: true },
  );

  return id;
});

/** Runs a case as Ana, for a new company that numbers these documents. */
export const inCompanyWith =
  (documents: Numbered) =>
  <A, E, R>(self: Effect.Effect<A, E, R>) =>
    Effect.flatMap(newCompany(documents), (id) => asIn("ana", id)(self)).pipe(
      asIn("ana", Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0000000000c1")),
    );

/** Runs part of a case as Lee. */
export const asLee = <A, E, R>(self: Effect.Effect<A, E, R>) =>
  Effect.flatMap(Tenancy.currentCompany, (id) => asIn("lee", id)(self));

/** Runs part of a case as Kim, whom the suites that need a third person say what they may do. */
export const asKim = <A, E, R>(self: Effect.Effect<A, E, R>) =>
  Effect.flatMap(Tenancy.currentCompany, (id) => asIn("kim", id)(self));

/** An amount as text, without its currency. */
export const amountOf = ({ amount }: { readonly amount: BigDecimal.BigDecimal }) =>
  BigDecimal.format(amount);
