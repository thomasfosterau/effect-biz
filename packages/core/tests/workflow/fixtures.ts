import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import type * as Account from "@thomasfosterau/effect-biz/workflow/Account";
import type * as ApprovalPolicy from "@thomasfosterau/effect-biz/workflow/ApprovalPolicy";
import * as Array from "effect/Array";
import type * as Effect from "effect/Effect";

export const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0000000000a1");
export const company = Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0000000000c1");

export const user = (id: string): Account.Account => ({ type: "User", id });

/** Runs an effect as a user, for the company. */
export const as =
  (id: string, tenantId = tenant) =>
  <A, E, R>(self: Effect.Effect<A, E, R>) =>
    self.pipe(
      Authorization.withActor(),
      Auth.Authorizer.CurrentPrincipal.provide(Auth.Entity.ref("User", id)),
      Tenancy.withCompany(company),
      Tenancy.withTenant(tenantId),
    );

export const aud = (amount: string) => Money.make(Decimal.make(amount), Currency.make("AUD"));

export const order = (entityId: string) => ({ entityKind: "PurchaseOrder", entityId });

export const step = (
  name: string,
  mode: ApprovalPolicy.Mode,
  ids: Array.NonEmptyReadonlyArray<string>,
): ApprovalPolicy.Step => ({
  name,
  approvers: { kind: "accounts", mode, accounts: Array.map(ids, user) },
});

export const managerStep: ApprovalPolicy.Step = {
  name: "Manager",
  approvers: { kind: "manager" },
};
