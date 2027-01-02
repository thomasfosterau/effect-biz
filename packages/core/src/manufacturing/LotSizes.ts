/**
 * The lot size service, which a provider implements: how much of each variant
 * planning has made or bought at once.
 *
 * See {@link LotSizes} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import { type CallContext, type Crud, type Verb, verbs } from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Provider from "../Provider.js";
import type * as Tenancy from "../Tenancy.js";
import * as LotSize from "./LotSize.js";
import type { ChangeError } from "./Routings.js";

/** What a caller may do with lot sizes. */
export type { Verb };

/** The actions this service authorises, on `LotSize::"<id>"` or `LotSize::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"lot-size", Verb> = Authorization.catalogue({
  resource: "lot-size",
  entityType: LotSize.ENTITY,
  verbs,
});

/** The lot size service's methods. */
export interface Service extends Crud<LotSize.LotSize, LotSize.LotSizeId> {
  /**
   * Creates a lot size of the current company. A second for the same variant
   * in the same warehouse, archived or not, is `AlreadyExists`. It is refused
   * for a warehouse that is archived or another company's
   * (`manufacturing.warehouse`), and for what is not kept in stock
   * (`manufacturing.not-stocked`).
   */
  readonly create: (
    input: LotSize.CreateInput,
  ) => Effect.Effect<
    LotSize.LotSize,
    ChangeError | BizError.AlreadyExists,
    CallContext | Tenancy.CompanyContext
  >;
  /** Changes how much is got at once, for the runs from now on. */
  readonly update: (
    id: LotSize.LotSizeId,
    input: LotSize.UpdateInput,
    version?: number,
  ) => Effect.Effect<LotSize.LotSize, ChangeError, CallContext>;
}

/**
 * The {@link LotSizes} service.
 *
 * @example
 * ```ts
 * import type * as Product from "@thomasfosterau/effect-biz/catalogue/Product";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import type * as Location from "@thomasfosterau/effect-biz/inventory/Location";
 * import * as LotSizes from "@thomasfosterau/effect-biz/manufacturing/LotSizes";
 *
 * // Loaves are baked by the oven, which takes 48.
 * export const byTheOven = (warehouseId: Location.WarehouseId, loaf: Product.VariantId) =>
 *   LotSizes.LotSizes.use((lotSizes) =>
 *     lotSizes.create({
 *       warehouseId,
 *       variantId: loaf,
 *       policy: { _tag: "Fixed", quantity: Decimal.make("48") },
 *     }),
 *   );
 *
 * console.log(LotSizes.actions.action("create")); // "lot-size:create"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class LotSizes extends Context.Service<LotSizes, Service>()(
  "@effect-biz/manufacturing/LotSizes/LotSizes",
) {}

/** What a provider writes of {@link LotSizes}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      create: Effect.fn("LotSizes.create")(function* (raw) {
        const input = yield* validated(LotSize.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("LotSizes.update")(function* (id, raw, version) {
        const input = yield* validated(LotSize.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      archive: Effect.fn("LotSizes.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      restore: Effect.fn("LotSizes.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
      get: Effect.fn("LotSizes.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("LotSizes.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
