/**
 * The transfer service: has goods go from one warehouse of a company to
 * another, by way of transit.
 *
 * To move goods within a warehouse, or at once, post a move with `Stock`.
 *
 * See {@link Transfers} for an example.
 *
 * @module
 */

import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import type * as Provider from "../Provider.js";
import type * as Query from "../Query.js";
import type * as Tenancy from "../Tenancy.js";
import type * as Stock from "./Stock.js";
import * as StockRecord from "./StockRecord.js";
import * as StockTransfer from "./StockTransfer.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

const verbs = [
  "read",
  "create",
  "update",
  "confirm",
  "ship",
  "receive",
  "close",
  "cancel",
] as const;

/** What a caller may do with transfers. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `StockTransfer::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"stock-transfer", Verb> = Authorization.catalogue({
  resource: "stock-transfer",
  entityType: StockTransfer.ENTITY,
  verbs,
});

/** What a command on a transfer gives. */
type Changed<R = never> = Effect.Effect<
  StockTransfer.StockTransfer,
  Stock.ChangeError,
  Parties.CallContext | R
>;

/** The transfer service's shape. */
export interface Service {
  /** Drafts a transfer between two warehouses of the current company. */
  readonly create: (input: StockTransfer.CreateInput) => Changed<Tenancy.CompanyContext>;
  /** Changes a draft. */
  readonly update: (
    id: StockTransfer.TransferId,
    input: StockTransfer.UpdateInput,
    version?: number,
  ) => Changed;
  /** Sets what there is aside for it; the rest waits for stock, as an order's does. */
  readonly confirm: (id: StockTransfer.TransferId, version?: number) => Changed;
  /** Has all that is set aside for it leave. What was short may go later. */
  readonly ship: (id: StockTransfer.TransferId, version?: number) => Changed;
  /** Takes in what arrived, and writes off what is lost. */
  readonly receive: (
    id: StockTransfer.TransferId,
    input?: StockTransfer.ReceiveInput,
    version?: number,
  ) => Changed;
  /** Gives up what has not gone yet, once nothing is in transit. */
  readonly close: (id: StockTransfer.TransferId, version?: number) => Changed;
  /** Cancels a transfer that nothing has gone of. */
  readonly cancel: (
    id: StockTransfer.TransferId,
    reason?: StockRecord.Text,
    version?: number,
  ) => Changed;
  /** The transfer with this id. */
  readonly get: (
    id: StockTransfer.TransferId,
  ) => Effect.Effect<
    StockTransfer.StockTransfer,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
  /** One page of the tenant's that match. */
  readonly find: (
    query: Query.Query<StockTransfer.StockTransfer>,
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<StockTransfer.StockTransfer>, Stock.FindError, Parties.CallContext>;
}

/**
 * The {@link Transfers} service.
 *
 * @example
 * ```ts
 * import * as Transfers from "@thomasfosterau/effect-biz/inventory/Transfers";
 *
 * console.log(Transfers.actions.action("ship")); // "stock-transfer:ship"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Transfers extends Context.Service<Transfers, Service>()(
  "@effect-biz/inventory/Transfers/Transfers",
) {}

/** What a provider writes of {@link Transfers}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      create: Effect.fn("Transfers.create")(function* (raw) {
        const input = yield* validated(StockTransfer.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("Transfers.update")(function* (id, raw, version) {
        const input = yield* validated(StockTransfer.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      confirm: Effect.fn("Transfers.confirm")(function* (id, version) {
        yield* authorize("confirm", id);
        return yield* provider.confirm(id, version);
      }),
      ship: Effect.fn("Transfers.ship")(function* (id, version) {
        yield* authorize("ship", id);
        return yield* provider.ship(id, version);
      }),
      receive: Effect.fn("Transfers.receive")(function* (id, raw = {}, version) {
        const input = yield* validated(StockTransfer.ReceiveInput, raw);
        yield* authorize("receive", id);
        return yield* provider.receive(id, input, version);
      }),
      close: Effect.fn("Transfers.close")(function* (id, version) {
        yield* authorize("close", id);
        return yield* provider.close(id, version);
      }),
      cancel: Effect.fn("Transfers.cancel")(function* (id, reason, version) {
        yield* authorize("cancel", id);
        return yield* provider.cancel(id, reason, version);
      }),
      get: Effect.fn("Transfers.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Transfers.find")(function* (query, request) {
        yield* authorize("read", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
