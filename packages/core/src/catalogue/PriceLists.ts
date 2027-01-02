/**
 * The price list service: a company's lists of prices, whom each is for, and what it is
 * based on.
 *
 * Each command validates its input, asks effect-auth's `Authorizer` (one of
 * {@link actions}), and commits its change and its event (`./PriceListEvent`) in
 * one unit of work.
 *
 * See {@link PriceLists} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Provider from "../Provider.js";
import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import * as Tenancy from "../Tenancy.js";
import * as Parties from "../party/Parties.js";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { authorizing, validated } from "../internal/service.js";
import { type Crud, guarded, type Verb, verbs } from "../internal/crud.js";
import * as PriceList from "./PriceList.js";

/** The actions this service authorises, on `PriceList::"<id>"` or `PriceList::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"price-list", Verb> = Authorization.catalogue({
  resource: "price-list",
  entityType: PriceList.ENTITY,
  verbs,
});

/** What creating or changing one fails with. */
export type ChangeError = Parties.CommandError | BizError.BusinessRuleViolation;

/** The price list service's shape: `find({ eq: { companyId } })` for a company's. */
export interface Service extends Crud<PriceList.PriceList, PriceList.PriceListId> {
  /**
   * Creates a price list for the current company. The list it is based on is
   * one of the company's in the same currency, and alike in including tax or
   * not: `catalogue.base-differs` otherwise.
   */
  readonly create: (
    input: PriceList.CreateInput,
  ) => Effect.Effect<
    PriceList.PriceList,
    Exclude<ChangeError, BizError.InvalidTransition>,
    Parties.CallContext | Tenancy.CompanyContext
  >;
  /** Changes the price list. Basing it on itself, however far off, is `catalogue.price-list-cycle`. */
  readonly update: (
    id: PriceList.PriceListId,
    input: PriceList.UpdateInput,
    version?: number,
  ) => Effect.Effect<PriceList.PriceList, ChangeError, Parties.CallContext>;
}

/**
 * The {@link PriceLists} service.
 *
 * @example
 * ```ts
 * import * as PriceLists from "@thomasfosterau/effect-biz/catalogue/PriceLists";
 *
 * console.log(PriceLists.actions.action("create")); // "price-list:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class PriceLists extends Context.Service<PriceLists, Service>()(
  "@effect-biz/catalogue/PriceLists/PriceLists",
) {}

/** What a provider writes of {@link PriceLists}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      ...guarded("PriceLists", authorize, provider),
      create: Effect.fn("PriceLists.create")(function* (raw) {
        const input = yield* validated(PriceList.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("PriceLists.update")(function* (id, raw, version) {
        const input = yield* validated(PriceList.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
    };
  });
