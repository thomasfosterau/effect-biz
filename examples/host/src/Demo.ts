/**
 * The demo tenant: its ids, which are fixed so that a request can be copied
 * from the README, and the people who may act for it.
 */
import * as Auth from "@thomasfosterau/effect-auth";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import type * as Access from "./Access.ts";

/** The tenant. */
export const tenantId = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-000000000001");

/** Its Australian company. */
export const australia = Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0000000000a1");

/** Its New Zealand company. */
export const newZealand = Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0000000000b1");

/** Ana runs the business. */
export const ana = Auth.Entity.ref("User", "ana");

/** Kim approves what others ask for. */
export const kim = Auth.Entity.ref("User", "kim");

/** Lee sells and buys. */
export const lee = Auth.Entity.ref("User", "lee");

/** Sam is a customer's, and sees their own tickets only. */
export const sam = Auth.Entity.ref("User", "sam");

/** The website, for the forms anybody may fill in. */
export const website = Auth.System.ref("website");

/** Everybody who may call the host. */
export const accounts: ReadonlyArray<Access.Account> = [
  { tenantId, principal: ana, roles: ["admin"] },
  { tenantId, principal: kim, roles: ["staff"] },
  { tenantId, principal: lee, roles: ["staff"] },
  { tenantId, principal: sam, roles: [] },
  { tenantId, principal: website, roles: [] },
];
