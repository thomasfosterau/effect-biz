/**
 * The purchase orders service: drafts orders, has them approved, sends them
 * to suppliers and changes them after.
 *
 * Who approves an order is the company's approval policy for `PurchaseOrder`,
 * by its total, its department and cost centre, and the categories of what it
 * buys. The provider's subscriber takes the decision back to the order. What
 * arrives and what is billed goes through `./Receiving`.
 *
 * See {@link PurchaseOrders} for an example.
 *
 * @module
 */

import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import * as Tenancy from "../Tenancy.js";
import * as PurchaseOrder from "./PurchaseOrder.js";
import * as PurchaseRequisition from "./PurchaseRequisition.js";
import * as PurchaseRequisitions from "./PurchaseRequisitions.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

const verbs = [
  "create",
  "read",
  "list",
  "update",
  "submit",
  "send",
  "carry-over",
  "amend",
  "cancel",
  "close",
  "reopen",
  "archive",
  "restore",
] as const;

/** What a caller may do with purchase orders. */
export type Verb = (typeof verbs)[number];

/**
 * The actions this service authorises, on `PurchaseOrder::"<id>"` or
 * `PurchaseOrder::"*"`, for the host's `AuthorizationModel`. `carry-over`
 * passes by approval, so give it only for a move from another system.
 */
export const actions: Authorization.Catalogue<"purchase-order", Verb> = Authorization.catalogue({
  resource: "purchase-order",
  entityType: PurchaseOrder.ENTITY,
  verbs,
});

/** What a command on something stored may fail with. */
export type ChangeError = PurchaseRequisitions.ChangeError;

type Id = PurchaseOrder.PurchaseOrderId;

type Changed = Effect.Effect<PurchaseOrder.PurchaseOrder, ChangeError, Parties.CallContext>;

/** The purchase orders service's shape. A command given a `version` refuses any other. */
export interface Service {
  /** Drafts an order of the current company's, in the supplier's currency unless given. */
  readonly create: (
    input: PurchaseOrder.CreateInput,
  ) => Effect.Effect<
    PurchaseOrder.PurchaseOrder,
    ChangeError,
    Parties.CallContext | Tenancy.CompanyContext
  >;
  /**
   * Drafts orders for lines of an approved requisition: one for each supplier
   * and destination. A price comes from the supplier's terms, or else the
   * requisition's estimate.
   *
   * Each order commits by itself. When one fails, those before it stay, and
   * calling again orders the lines that are left.
   */
  readonly createFromRequisition: (
    id: PurchaseRequisition.PurchaseRequisitionId,
    input?: PurchaseOrder.FromRequisitionInput,
  ) => Effect.Effect<ReadonlyArray<PurchaseOrder.PurchaseOrder>, ChangeError, Parties.CallContext>;
  /**
   * Brings in an order of the current company's that another system had, as it
   * was there: sent to the supplier, and as far received and billed as it says.
   * It takes `carry-over` alone, and nobody is asked to approve it. Only what
   * had not arrived there is expected here. No receipt, bill or stock movement
   * is recorded for what had, and no event but `purchasing.order.carried-over`.
   */
  readonly carryOver: (
    input: PurchaseOrder.CarryOverInput,
  ) => Effect.Effect<
    PurchaseOrder.PurchaseOrder,
    ChangeError,
    Parties.CallContext | Tenancy.CompanyContext
  >;
  /** The one with this id. */
  readonly get: (
    id: Id,
  ) => Effect.Effect<
    PurchaseOrder.PurchaseOrder,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
  /** One page of the tenant's that match. */
  readonly find: (
    query: PurchaseOrder.PurchaseOrderQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<PurchaseOrder.PurchaseOrder>,
    PurchaseRequisitions.FindError,
    Parties.CallContext
  >;
  /** Changes what a draft says besides its lines. */
  readonly update: (id: Id, input: PurchaseOrder.UpdateInput, version?: number) => Changed;
  /** Adds a line to a draft. */
  readonly addLine: (id: Id, input: PurchaseOrder.LineInput, version?: number) => Changed;
  /** Changes a line of a draft. */
  readonly updateLine: (
    id: Id,
    lineId: PurchaseOrder.LineId,
    input: PurchaseOrder.LineUpdate,
    version?: number,
  ) => Changed;
  /** Removes a line of a draft; what it was bought for on a requisition may be ordered again. */
  readonly removeLine: (id: Id, lineId: PurchaseOrder.LineId, version?: number) => Changed;
  /**
   * Submits a draft for approval. It takes `approval-request:request` too, and
   * is approved at once when the company's policy asks for nobody.
   */
  readonly submit: (id: Id, comment?: string, version?: number) => Changed;
  /**
   * Makes an order that was not sent a draft again, or drops an amendment that
   * waits for approval; what was asked for is withdrawn.
   */
  readonly revise: (id: Id, version?: number) => Changed;
  /**
   * Says that an approved order goes to the supplier, with their details as
   * they are now. The host sends it on `purchasing.order.sent`.
   */
  readonly send: (id: Id, version?: number) => Changed;
  /**
   * Changes an order that was sent, and records what changed. A line goes no
   * lower than what arrived (`purchasing.already-received`). One that comes to
   * more than was approved waits, as the order's `proposal`, until that is.
   */
  readonly amend: (id: Id, input: PurchaseOrder.AmendInput, version?: number) => Changed;
  /**
   * Cancels an order that was not sent, or whatever has not arrived of one
   * that was. What was not bought of a requisition may be ordered again once
   * its line is cancelled whole.
   */
  readonly cancel: (id: Id, input?: PurchaseOrder.CancelInput, version?: number) => Changed;
  /** Closes an order that all of is received: cancel the rest of one that is not first. */
  readonly close: (id: Id, version?: number) => Changed;
  /** Reopens a closed order. */
  readonly reopen: (id: Id, version?: number) => Changed;
  /** Archives an order that is over: it changes no more until it is restored. */
  readonly archive: (id: Id, version?: number) => Changed;
  /** Restores an archived one. */
  readonly restore: (id: Id, version?: number) => Changed;
}

/**
 * The {@link PurchaseOrders} service.
 *
 * @example
 * ```ts
 * import * as PurchaseOrders from "@thomasfosterau/effect-biz/purchasing/PurchaseOrders";
 *
 * console.log(PurchaseOrders.actions.action("send")); // "purchase-order:send"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class PurchaseOrders extends Context.Service<PurchaseOrders, Service>()(
  "@effect-biz/purchasing/PurchaseOrders/PurchaseOrders",
) {}

/**
 * What a provider writes of {@link PurchaseOrders}. It keeps the caller's permission in
 * its signature, as it reads parties and asks for approval in the caller's name.
 */
export type Implementation = Service;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    const authorizeRequisition = authorizing(authorizer, PurchaseRequisitions.actions);
    return {
      create: Effect.fn("PurchaseOrders.create")(function* (raw) {
        const input = yield* validated(PurchaseOrder.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      createFromRequisition: Effect.fn("PurchaseOrders.createFromRequisition")(function* (
        id,
        raw = {},
      ) {
        const input = yield* validated(PurchaseOrder.FromRequisitionInput, raw);
        yield* authorizeRequisition("read", id);
        yield* authorize("create", "*");
        return yield* provider.createFromRequisition(id, input);
      }),
      carryOver: Effect.fn("PurchaseOrders.carryOver")(function* (raw) {
        const input = yield* validated(PurchaseOrder.CarryOverInput, raw);
        yield* authorize("carry-over", "*");
        return yield* provider.carryOver(input);
      }),
      get: Effect.fn("PurchaseOrders.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("PurchaseOrders.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
      update: Effect.fn("PurchaseOrders.update")(function* (id, raw, version) {
        const input = yield* validated(PurchaseOrder.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      addLine: Effect.fn("PurchaseOrders.addLine")(function* (id, raw, version) {
        const input = yield* validated(PurchaseOrder.LineInput, raw);
        yield* authorize("update", id);
        return yield* provider.addLine(id, input, version);
      }),
      updateLine: Effect.fn("PurchaseOrders.updateLine")(function* (id, lineId, raw, version) {
        const input = yield* validated(PurchaseOrder.LineUpdate, raw);
        yield* authorize("update", id);
        return yield* provider.updateLine(id, lineId, input, version);
      }),
      removeLine: Effect.fn("PurchaseOrders.removeLine")(function* (id, lineId, version) {
        yield* authorize("update", id);
        return yield* provider.removeLine(id, lineId, version);
      }),
      submit: Effect.fn("PurchaseOrders.submit")(function* (id, comment, version) {
        yield* authorize("submit", id);
        return yield* provider.submit(id, comment, version);
      }),
      revise: Effect.fn("PurchaseOrders.revise")(function* (id, version) {
        yield* authorize("update", id);
        return yield* provider.revise(id, version);
      }),
      send: Effect.fn("PurchaseOrders.send")(function* (id, version) {
        yield* authorize("send", id);
        return yield* provider.send(id, version);
      }),
      amend: Effect.fn("PurchaseOrders.amend")(function* (id, raw, version) {
        const input = yield* validated(PurchaseOrder.AmendInput, raw);
        yield* authorize("amend", id);
        return yield* provider.amend(id, input, version);
      }),
      cancel: Effect.fn("PurchaseOrders.cancel")(function* (id, raw = {}, version) {
        const input = yield* validated(PurchaseOrder.CancelInput, raw);
        yield* authorize("cancel", id);
        return yield* provider.cancel(id, input, version);
      }),
      close: Effect.fn("PurchaseOrders.close")(function* (id, version) {
        yield* authorize("close", id);
        return yield* provider.close(id, version);
      }),
      reopen: Effect.fn("PurchaseOrders.reopen")(function* (id, version) {
        yield* authorize("reopen", id);
        return yield* provider.reopen(id, version);
      }),
      archive: Effect.fn("PurchaseOrders.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      restore: Effect.fn("PurchaseOrders.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
    };
  });
