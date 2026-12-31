/**
 * The shipment service: picks what is set aside for sales orders, packs it,
 * and sends it.
 *
 * Until it leaves, stock stays where it is and promised to its order. What
 * was not picked stays promised to it too, for the next shipment.
 *
 * See {@link Shipments} for an example.
 *
 * @module
 */

import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import { authorizing, refuseIf, validated } from "../internal/service.js";
import { violation } from "./internal/service.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import type * as Provider from "../Provider.js";
import type * as Tenancy from "../Tenancy.js";
import * as Carriers from "./Carriers.js";
import * as Shipment from "./Shipment.js";
import type * as Stock from "./Stock.js";
import * as StockRecord from "./StockRecord.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

const verbs = [
  "read",
  "create",
  "update",
  "pick",
  "pack",
  "book",
  "ship",
  "deliver",
  "cancel",
] as const;

/** What a caller may do with shipments. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `Shipment::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"shipment", Verb> = Authorization.catalogue({
  resource: "shipment",
  entityType: Shipment.ENTITY,
  verbs,
});

/** What a command on a shipment gives. */
type Changed<R = never> = Effect.Effect<
  Shipment.Shipment,
  Stock.ChangeError,
  Parties.CallContext | R
>;

type ReadError = BizError.Forbidden | BizError.Unavailable | BizError.NotFound;

/** The shipment service's shape. */
export interface Service {
  /**
   * Drafts a shipment for the current company of what is set aside in a
   * warehouse for some sales orders, and in no other shipment. An order that
   * is to go out all at once is refused until all of it is set aside.
   */
  readonly create: (input: Shipment.CreateInput) => Changed<Tenancy.CompanyContext>;
  /** Changes where it goes, or when. */
  readonly update: (
    id: Shipment.ShipmentId,
    input: Shipment.UpdateInput,
    version?: number,
  ) => Changed;
  /** Gives it to pickers. */
  readonly start: (id: Shipment.ShipmentId, version?: number) => Changed;
  /**
   * What to pick for some shipments, in the order of the locations' codes:
   * give several for a wave.
   */
  readonly pickList: (
    ids: ReadonlyArray<Shipment.ShipmentId>,
  ) => Effect.Effect<
    Shipment.PickList,
    ReadError | BizError.BusinessRuleViolation,
    Parties.CallContext
  >;
  /**
   * Says what was picked. Each says all that was taken of a lot from a
   * location, in place of what was said of it before.
   */
  readonly pick: (id: Shipment.ShipmentId, input?: Shipment.PickInput, version?: number) => Changed;
  /** Closes the packages. What was not picked is no part of the shipment any more. */
  readonly pack: (id: Shipment.ShipmentId, input?: Shipment.PackInput, version?: number) => Changed;
  /** What carriers would ask for it. */
  readonly quote: (
    id: Shipment.ShipmentId,
  ) => Effect.Effect<
    ReadonlyArray<Carriers.Quote>,
    ReadError | BizError.BusinessRuleViolation,
    Parties.CallContext
  >;
  /** Books a carrier for what is packed, and keeps its label and tracking numbers. */
  readonly book: (id: Shipment.ShipmentId, input: Shipment.BookInput, version?: number) => Changed;
  /** Lets it leave: its stock goes to the customer. */
  readonly ship: (id: Shipment.ShipmentId, input?: Shipment.ShipInput, version?: number) => Changed;
  /** Where its carrier says it is. */
  readonly track: (
    id: Shipment.ShipmentId,
  ) => Effect.Effect<
    Carriers.Tracking,
    ReadError | BizError.BusinessRuleViolation,
    Parties.CallContext
  >;
  /** Says that it arrived. */
  readonly deliver: (id: Shipment.ShipmentId, version?: number) => Changed;
  /** Cancels a shipment that has yet to leave. */
  readonly cancel: (
    id: Shipment.ShipmentId,
    reason?: StockRecord.Text,
    version?: number,
  ) => Changed;
  /** What the note that goes with it says. */
  readonly deliveryNote: (
    id: Shipment.ShipmentId,
  ) => Effect.Effect<
    Shipment.DeliveryNote,
    ReadError | BizError.BusinessRuleViolation,
    Parties.CallContext
  >;
  /** The shipment with this id. */
  readonly get: (
    id: Shipment.ShipmentId,
  ) => Effect.Effect<Shipment.Shipment, ReadError, Parties.CallContext>;
  /** One page of the tenant's that match. */
  readonly find: (
    query: Shipment.ShipmentQuery,
    request?: Page.Request,
  ) => Effect.Effect<Page.Page<Shipment.Shipment>, Stock.FindError, Parties.CallContext>;
}

/**
 * The {@link Shipments} service.
 *
 * @example
 * ```ts
 * import * as Shipments from "@thomasfosterau/effect-biz/inventory/Shipments";
 *
 * console.log(Shipments.actions.action("ship")); // "shipment:ship"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Shipments extends Context.Service<Shipments, Service>()(
  "@effect-biz/inventory/Shipments/Shipments",
) {}

/** What a provider writes of {@link Shipments}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      create: Effect.fn("Shipments.create")(function* (raw) {
        const input = yield* validated(Shipment.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("Shipments.update")(function* (id, raw, version) {
        const input = yield* validated(Shipment.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      start: Effect.fn("Shipments.start")(function* (id, version) {
        yield* authorize("pick", id);
        return yield* provider.start(id, version);
      }),
      pickList: Effect.fn("Shipments.pickList")(function* (ids) {
        yield* refuseIf(ids.length > 50, () =>
          violation("too-many-shipments", "Pick at most 50 shipments at once"),
        );
        yield* Effect.forEach(Array.dedupe(ids), (id) => authorize("read", id), {
          concurrency: 1,
          discard: true,
        });
        return yield* provider.pickList(ids);
      }),
      pick: Effect.fn("Shipments.pick")(function* (id, raw = {}, version) {
        const input = yield* validated(Shipment.PickInput, raw);
        yield* authorize("pick", id);
        return yield* provider.pick(id, input, version);
      }),
      pack: Effect.fn("Shipments.pack")(function* (id, raw = {}, version) {
        const input = yield* validated(Shipment.PackInput, raw);
        yield* authorize("pack", id);
        return yield* provider.pack(id, input, version);
      }),
      quote: Effect.fn("Shipments.quote")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.quote(id);
      }),
      book: Effect.fn("Shipments.book")(function* (id, raw, version) {
        const input = yield* validated(Shipment.BookInput, raw);
        yield* authorize("book", id);
        return yield* provider.book(id, input, version);
      }),
      ship: Effect.fn("Shipments.ship")(function* (id, raw = {}, version) {
        const input = yield* validated(Shipment.ShipInput, raw);
        yield* authorize("ship", id);
        return yield* provider.ship(id, input, version);
      }),
      track: Effect.fn("Shipments.track")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.track(id);
      }),
      deliver: Effect.fn("Shipments.deliver")(function* (id, version) {
        yield* authorize("deliver", id);
        return yield* provider.deliver(id, version);
      }),
      cancel: Effect.fn("Shipments.cancel")(function* (id, reason, version) {
        yield* authorize("cancel", id);
        return yield* provider.cancel(id, reason, version);
      }),
      deliveryNote: Effect.fn("Shipments.deliveryNote")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.deliveryNote(id);
      }),
      get: Effect.fn("Shipments.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Shipments.find")(function* (query, request) {
        yield* authorize("read", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
