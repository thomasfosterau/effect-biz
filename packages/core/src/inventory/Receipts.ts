/**
 * The receipt service: takes goods in, inspects what was held, and puts away
 * what came to a dock.
 *
 * What is posted is set aside at once for those that wait for it, and what
 * was expected of the document it came from is expected no more.
 *
 * See {@link Receipts} for an example.
 *
 * @module
 */

import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import type * as Provider from "../Provider.js";
import type * as Tenancy from "../Tenancy.js";
import type * as Stock from "./Stock.js";
import * as StockReceipt from "./StockReceipt.js";
import * as StockRecord from "./StockRecord.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

const verbs = ["read", "create", "update", "post", "inspect", "put-away", "cancel"] as const;

/** What a caller may do with receipts. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `StockReceipt::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"stock-receipt", Verb> = Authorization.catalogue({
  resource: "stock-receipt",
  entityType: StockReceipt.ENTITY,
  verbs,
});

/** What a command on a receipt gives. */
type Changed<R = never> = Effect.Effect<
  StockReceipt.StockReceipt,
  Stock.ChangeError,
  Parties.CallContext | R
>;

/** The receipt service's shape. */
export interface Service {
  /** Drafts a receipt for the current company: of what it says, or of all a document is still to bring. */
  readonly create: (input: StockReceipt.CreateInput) => Changed<Tenancy.CompanyContext>;
  /** Changes a draft. */
  readonly update: (
    id: StockReceipt.ReceiptId,
    input: StockReceipt.UpdateInput,
    version?: number,
  ) => Changed;
  /** Takes the goods in. More than was ordered is taken all the same. */
  readonly post: (id: StockReceipt.ReceiptId, version?: number) => Changed;
  /** Says what came of an inspection: the good ones go to stock, the others to scrap. */
  readonly inspect: (
    id: StockReceipt.ReceiptId,
    input: StockReceipt.InspectInput,
    version?: number,
  ) => Changed;
  /** Moves goods from where they were received to where they are kept. */
  readonly putAway: (
    id: StockReceipt.ReceiptId,
    input: StockReceipt.PutAwayInput,
    version?: number,
  ) => Changed;
  /** Cancels a draft. */
  readonly cancel: (
    id: StockReceipt.ReceiptId,
    reason?: StockRecord.Text,
    version?: number,
  ) => Changed;
  /** The receipt with this id. */
  readonly get: (
    id: StockReceipt.ReceiptId,
  ) => Effect.Effect<
    StockReceipt.StockReceipt,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
  /** One page of the tenant's that match. */
  readonly find: (
    query: StockReceipt.StockReceiptQuery,
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<StockReceipt.StockReceipt>, Stock.FindError, Parties.CallContext>;
}

/**
 * The {@link Receipts} service.
 *
 * @example
 * ```ts
 * import * as Receipts from "@thomasfosterau/effect-biz/inventory/Receipts";
 *
 * console.log(Receipts.actions.action("post")); // "stock-receipt:post"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Receipts extends Context.Service<Receipts, Service>()(
  "@effect-biz/inventory/Receipts/Receipts",
) {}

/** What a provider writes of {@link Receipts}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      create: Effect.fn("Receipts.create")(function* (raw) {
        const input = yield* validated(StockReceipt.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("Receipts.update")(function* (id, raw, version) {
        const input = yield* validated(StockReceipt.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      post: Effect.fn("Receipts.post")(function* (id, version) {
        yield* authorize("post", id);
        return yield* provider.post(id, version);
      }),
      inspect: Effect.fn("Receipts.inspect")(function* (id, raw, version) {
        const input = yield* validated(StockReceipt.InspectInput, raw);
        yield* authorize("inspect", id);
        return yield* provider.inspect(id, input, version);
      }),
      putAway: Effect.fn("Receipts.putAway")(function* (id, raw, version) {
        const input = yield* validated(StockReceipt.PutAwayInput, raw);
        yield* authorize("put-away", id);
        return yield* provider.putAway(id, input, version);
      }),
      cancel: Effect.fn("Receipts.cancel")(function* (id, reason, version) {
        yield* authorize("cancel", id);
        return yield* provider.cancel(id, reason, version);
      }),
      get: Effect.fn("Receipts.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Receipts.find")(function* (query, request) {
        yield* authorize("read", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
