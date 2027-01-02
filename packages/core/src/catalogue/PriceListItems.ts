/**
 * The price list item service: what each thing costs on a price list.
 *
 * Each command validates its input, asks effect-auth's `Authorizer` (one of
 * {@link actions}), and commits its change and its event (`./PriceListItemEvent`) in
 * one unit of work.
 *
 * See {@link PriceListItems} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Provider from "../Provider.js";
import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import * as Parties from "../party/Parties.js";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { authorizing, validated } from "../internal/service.js";
import { type Crud, guarded, type Verb, verbs } from "../internal/crud.js";
import * as PriceListItem from "./PriceListItem.js";

/** The actions this service authorises, on `PriceListItem::"<id>"` or `PriceListItem::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"price-list-item", Verb> = Authorization.catalogue({
  resource: "price-list-item",
  entityType: PriceListItem.ENTITY,
  verbs,
});

/** What creating or changing one fails with. */
export type ChangeError = Parties.CommandError | BizError.BusinessRuleViolation;

/** The price list item service's shape: `find({ eq: { priceListId } })` for a list's. */
export interface Service extends Crud<PriceListItem.PriceListItem, PriceListItem.PriceListItemId> {
  /**
   * Prices a variant, a product or a category on a list, in a unit. A list
   * has one item for each of them in a unit: a second is
   * `catalogue.item-exists`. A price in another currency than the list's is
   * `catalogue.currency-differs`; one off the base of a list that has none,
   * `catalogue.no-base-list`.
   */
  readonly create: (
    input: PriceListItem.CreateInput,
  ) => Effect.Effect<
    PriceListItem.PriceListItem,
    Exclude<ChangeError, BizError.InvalidTransition>,
    Parties.CallContext
  >;
  /** Changes the item's prices. */
  readonly update: (
    id: PriceListItem.PriceListItemId,
    input: PriceListItem.UpdateInput,
    version?: number,
  ) => Effect.Effect<PriceListItem.PriceListItem, ChangeError, Parties.CallContext>;
}

/**
 * The {@link PriceListItems} service.
 *
 * @example
 * ```ts
 * import * as PriceListItems from "@thomasfosterau/effect-biz/catalogue/PriceListItems";
 *
 * console.log(PriceListItems.actions.action("create")); // "price-list-item:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class PriceListItems extends Context.Service<PriceListItems, Service>()(
  "@effect-biz/catalogue/PriceListItems/PriceListItems",
) {}

/** What a provider writes of {@link PriceListItems}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      ...guarded("PriceListItems", authorize, provider),
      create: Effect.fn("PriceListItems.create")(function* (raw) {
        const input = yield* validated(PriceListItem.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("PriceListItems.update")(function* (id, raw, version) {
        const input = yield* validated(PriceListItem.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
    };
  });
