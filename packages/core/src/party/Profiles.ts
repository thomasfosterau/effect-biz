/**
 * The profile service: the terms each of a tenant's companies trades with a
 * party on.
 *
 * Its commands work as `./Parties`' do: each validates its input and
 * authorises it as the `CurrentPrincipal` ({@link customerActions},
 * {@link supplierActions}) before the provider commits its change and its
 * event (`./ProfileEvent`), and takes the version the caller loaded as an
 * optional last argument.
 *
 * It holds a credit limit and a hold, but does not know what a customer owes:
 * the module that sells on credit compares the two.
 *
 * See {@link Profiles} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Provider from "../Provider.js";
import type * as Query from "../Query.js";
import type * as Tenancy from "../Tenancy.js";
import type * as Parties from "./Parties.js";
import type * as Party from "./Party.js";
import * as Profile from "./Profile.js";

type CustomerVerb = "read" | "list" | "set" | "place-hold" | "release-hold";

type SupplierVerb = "read" | "list" | "set";

/**
 * The actions on a customer profile (`CustomerProfile::"<company id>.<party id>"`),
 * for the host's `AuthorizationModel`. `customer-profile:list` is on
 * `CustomerProfile::"*"` and grants every one of the tenant's.
 */
export const customerActions: Authorization.Catalogue<"customer-profile", CustomerVerb> =
  Authorization.catalogue({
    resource: "customer-profile",
    entityType: Profile.CUSTOMER_ENTITY,
    verbs: ["read", "list", "set", "place-hold", "release-hold"],
  });

/** The actions on a supplier profile, as {@link customerActions} are on a customer's. */
export const supplierActions: Authorization.Catalogue<"supplier-profile", SupplierVerb> =
  Authorization.catalogue({
    resource: "supplier-profile",
    entityType: Profile.SUPPLIER_ENTITY,
    verbs: ["read", "list", "set"],
  });

/** What reading one profile fails with. */
type ReadError = BizError.Forbidden | BizError.Unavailable | BizError.NotFound;

/** What reading a page of profiles fails with. */
type FindError = BizError.Forbidden | BizError.Unavailable | BizError.ValidationError;

/** The profile service's shape. A party with no profile with the company is `NotFound`. */
export interface Service {
  /** The party's terms as a customer of the company. */
  readonly getCustomerProfile: (
    companyId: Tenancy.CompanyId,
    partyId: Party.PartyId,
  ) => Effect.Effect<Profile.CustomerProfile, ReadError, Parties.CallContext>;
  /** One page of the customer profiles that match: a party's, a company's, those on credit hold. */
  readonly findCustomerProfiles: (
    query: Query.Query<Profile.CustomerProfile>,
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<Profile.CustomerProfile>, FindError, Parties.CallContext>;
  /**
   * Creates the party's customer profile with the company, or replaces all of
   * its terms. A credit hold stays as it is. The company and the party must
   * exist and be active, each address must be one of the party's, and the
   * sales rep must be an employee.
   */
  readonly setCustomerProfile: (
    companyId: Tenancy.CompanyId,
    partyId: Party.PartyId,
    input: Profile.CustomerInput,
    version?: number,
  ) => Effect.Effect<Profile.CustomerProfile, Parties.CommandError, Parties.CallContext>;
  /** Refuses the customer new credit with the company; one already held changes nothing. */
  readonly placeOnCreditHold: (
    companyId: Tenancy.CompanyId,
    partyId: Party.PartyId,
    version?: number,
  ) => Effect.Effect<Profile.CustomerProfile, Parties.CommandError, Parties.CallContext>;
  /** Ends a credit hold; a customer not held changes nothing. */
  readonly releaseCreditHold: (
    companyId: Tenancy.CompanyId,
    partyId: Party.PartyId,
    version?: number,
  ) => Effect.Effect<Profile.CustomerProfile, Parties.CommandError, Parties.CallContext>;
  /** The party's terms as a supplier of the company. */
  readonly getSupplierProfile: (
    companyId: Tenancy.CompanyId,
    partyId: Party.PartyId,
  ) => Effect.Effect<Profile.SupplierProfile, ReadError, Parties.CallContext>;
  /** One page of the supplier profiles that match. */
  readonly findSupplierProfiles: (
    query: Query.Query<Profile.SupplierProfile>,
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<Profile.SupplierProfile>, FindError, Parties.CallContext>;
  /** Creates the party's supplier profile with the company, or replaces all of its terms. */
  readonly setSupplierProfile: (
    companyId: Tenancy.CompanyId,
    partyId: Party.PartyId,
    input: Profile.SupplierInput,
    version?: number,
  ) => Effect.Effect<Profile.SupplierProfile, Parties.CommandError, Parties.CallContext>;
}

/**
 * The profile service.
 *
 * @example
 * ```ts
 * import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
 *
 * console.log(Profiles.customerActions.action("place-hold")); // "customer-profile:place-hold"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Profiles extends Context.Service<Profiles, Service>()(
  "@effect-biz/party/Profiles/Profiles",
) {}

/** What a provider writes of {@link Profiles}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const onCustomer = authorizing(authorizer, customerActions);
    const onSupplier = authorizing(authorizer, supplierActions);
    return {
      getCustomerProfile: Effect.fn("Profiles.getCustomerProfile")(function* (companyId, partyId) {
        yield* onCustomer("read", Profile.profileIdOf(companyId, partyId));
        return yield* provider.getCustomerProfile(companyId, partyId);
      }),
      findCustomerProfiles: Effect.fn("Profiles.findCustomerProfiles")(function* (query, request) {
        yield* onCustomer("list", "*");
        return yield* provider.findCustomerProfiles(query, request);
      }),
      setCustomerProfile: Effect.fn("Profiles.setCustomerProfile")(
        function* (companyId, partyId, raw, version) {
          const input = yield* validated(Profile.CustomerInput, raw);
          yield* onCustomer("set", Profile.profileIdOf(companyId, partyId));
          return yield* provider.setCustomerProfile(companyId, partyId, input, version);
        },
      ),
      placeOnCreditHold: Effect.fn("Profiles.placeOnCreditHold")(
        function* (companyId, partyId, version) {
          yield* onCustomer("place-hold", Profile.profileIdOf(companyId, partyId));
          return yield* provider.placeOnCreditHold(companyId, partyId, version);
        },
      ),
      releaseCreditHold: Effect.fn("Profiles.releaseCreditHold")(
        function* (companyId, partyId, version) {
          yield* onCustomer("release-hold", Profile.profileIdOf(companyId, partyId));
          return yield* provider.releaseCreditHold(companyId, partyId, version);
        },
      ),
      getSupplierProfile: Effect.fn("Profiles.getSupplierProfile")(function* (companyId, partyId) {
        yield* onSupplier("read", Profile.profileIdOf(companyId, partyId));
        return yield* provider.getSupplierProfile(companyId, partyId);
      }),
      findSupplierProfiles: Effect.fn("Profiles.findSupplierProfiles")(function* (query, request) {
        yield* onSupplier("list", "*");
        return yield* provider.findSupplierProfiles(query, request);
      }),
      setSupplierProfile: Effect.fn("Profiles.setSupplierProfile")(
        function* (companyId, partyId, raw, version) {
          const input = yield* validated(Profile.SupplierInput, raw);
          yield* onSupplier("set", Profile.profileIdOf(companyId, partyId));
          return yield* provider.setSupplierProfile(companyId, partyId, input, version);
        },
      ),
    };
  });
