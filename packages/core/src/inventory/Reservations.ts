/**
 * The reservation service: what stock is promised to which document.
 *
 * A document says all that it needs, and what there is of it is set aside at
 * once. The rest is a backorder, which is served when more arrives, in the
 * order that the host's `AllocationStrategy` says. More is never set aside
 * than there is, whoever asks at the same time.
 *
 * See {@link Reservations} for an example.
 *
 * @module
 */

import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import type * as Provider from "../Provider.js";
import type * as Query from "../Query.js";
import * as Reservation from "./Reservation.js";
import type * as Stock from "./Stock.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

const verbs = ["read", "request", "release", "allocate"] as const;

/** What a caller may do with reservations. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `StockReservation::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"stock-reservation", Verb> = Authorization.catalogue({
  resource: "stock-reservation",
  entityType: Reservation.ENTITY,
  verbs,
});

/** What a command on a document's reservations gives: each as it is after. */
type Reserved = Effect.Effect<
  ReadonlyArray<Reservation.Reservation>,
  Stock.ChangeError,
  Parties.CallContext
>;

/** The reservation service's shape. */
export interface Service {
  /**
   * Makes what a document needs so: all of it, each time. Asking twice for the
   * same changes nothing, and what it no longer names is released.
   */
  readonly request: (input: Reservation.RequestInput) => Reserved;
  /** Releases all that a document needs, and shares it out among the rest. */
  readonly release: (input: Reservation.ReleaseInput) => Reserved;
  /**
   * Shares out what a warehouse has of some variants to those that wait for
   * it. That happens by itself when stock arrives or is released; this is for
   * when who may have it changed, as when a location became pickable.
   */
  readonly allocate: (
    input: Reservation.AllocateInput,
  ) => Effect.Effect<void, Stock.ChangeError, Parties.CallContext>;
  /** The reservation with this id. */
  readonly get: (
    id: Reservation.ReservationId,
  ) => Effect.Effect<
    Reservation.Reservation,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
  /** One page of the tenant's that match: with `isShort`, the backorders. */
  readonly find: (
    query: Query.Query<Reservation.Reservation>,
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<Reservation.Reservation>, Stock.FindError, Parties.CallContext>;
}

/**
 * The {@link Reservations} service.
 *
 * @example
 * ```ts
 * import * as Reservations from "@thomasfosterau/effect-biz/inventory/Reservations";
 *
 * console.log(Reservations.actions.action("request")); // "stock-reservation:request"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Reservations extends Context.Service<Reservations, Service>()(
  "@effect-biz/inventory/Reservations/Reservations",
) {}

/** What a provider writes of {@link Reservations}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      request: Effect.fn("Reservations.request")(function* (raw) {
        const input = yield* validated(Reservation.RequestInput, raw);
        yield* authorize("request", "*");
        return yield* provider.request(input);
      }),
      release: Effect.fn("Reservations.release")(function* (raw) {
        const input = yield* validated(Reservation.ReleaseInput, raw);
        yield* authorize("release", "*");
        return yield* provider.release(input);
      }),
      allocate: Effect.fn("Reservations.allocate")(function* (raw) {
        const input = yield* validated(Reservation.AllocateInput, raw);
        yield* authorize("allocate", "*");
        return yield* provider.allocate(input);
      }),
      get: Effect.fn("Reservations.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Reservations.find")(function* (query, request) {
        yield* authorize("read", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
