import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
import * as Quantity from "@thomasfosterau/effect-biz/Quantity";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";

/** The tenant most cases run under. */
export const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0000000000a1");

/** Another tenant. */
export const otherTenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0000000000b2");

/** The company most cases run for. */
export const company = Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0000000000c1");

export const unit = (code: string) => Quantity.UnitCode.make(code);
export const decimal = Decimal.make;
export const quantity = (amount: string, code = "EA") =>
  new Quantity.Quantity({ amount: decimal(amount), unit: unit(code) });
export const AUD = Currency.make("AUD");
export const money = (amount: string, currency = AUD) => Money.make(decimal(amount), currency);
export const percent = (value: string) => new Percentage.Percentage({ value: decimal(value) });
export const day = (text: string) => CalendarDate.CalendarDate.make(text);

/** A quantity or money as text: `"12 EA"`. */
export const show = (value: Quantity.Quantity | Money.Money) =>
  `${BigDecimal.format(value.amount)} ${"unit" in value ? value.unit : value.currency}`;

/** Runs an effect as a user, for the company of a tenant. */
export const as =
  (user: string, tenantId = tenant) =>
  <A, E, R>(self: Effect.Effect<A, E, R>) =>
    self.pipe(
      Authorization.withActor(),
      Auth.Authorizer.CurrentPrincipal.provide(Auth.Entity.ref("User", user)),
      Tenancy.withCompany(company),
      Tenancy.withTenant(tenantId),
    );
