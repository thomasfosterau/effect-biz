/**
 * The requests for quotation service: asks several suppliers for a price,
 * keeps what they quote, compares it and orders from the winners.
 *
 * See {@link RequestsForQuotation} for an example.
 *
 * @module
 */

import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import * as Tenancy from "../Tenancy.js";
import * as Document from "./Document.js";
import * as PurchaseOrder from "./PurchaseOrder.js";
import * as PurchaseOrders from "./PurchaseOrders.js";
import * as PurchaseRequisitions from "./PurchaseRequisitions.js";
import * as RequestForQuotation from "./RequestForQuotation.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

const verbs = [
  "create",
  "read",
  "list",
  "update",
  "send",
  "quote",
  "award",
  "close",
  "archive",
  "restore",
] as const;

/** What a caller may do with requests for quotation. */
export type Verb = (typeof verbs)[number];

/**
 * The actions this service authorises, on `RequestForQuotation::"<id>"` or
 * `RequestForQuotation::"*"`, for the host's `AuthorizationModel`.
 */
export const actions: Authorization.Catalogue<"request-for-quotation", Verb> =
  Authorization.catalogue({
    resource: "request-for-quotation",
    entityType: RequestForQuotation.ENTITY,
    verbs,
  });

type Id = RequestForQuotation.RequestForQuotationId;

type Changed = Effect.Effect<
  RequestForQuotation.RequestForQuotation,
  PurchaseOrders.ChangeError,
  Parties.CallContext
>;

/** The requests for quotation service's shape. A command given a `version` refuses any other. */
export interface Service {
  /**
   * Drafts a request of the current company's, for lines of approved
   * requisitions and others. A requisition's line is in one request, or on one
   * order, at a time (`purchasing.already-sourced`).
   */
  readonly create: (
    input: RequestForQuotation.CreateInput,
  ) => Effect.Effect<
    RequestForQuotation.RequestForQuotation,
    PurchaseOrders.ChangeError,
    Parties.CallContext | Tenancy.CompanyContext
  >;
  /** The one with this id. */
  readonly get: (
    id: Id,
  ) => Effect.Effect<
    RequestForQuotation.RequestForQuotation,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
  /** One page of the tenant's that match. */
  readonly find: (
    query: RequestForQuotation.RequestForQuotationQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<RequestForQuotation.RequestForQuotation>,
    PurchaseRequisitions.FindError,
    Parties.CallContext
  >;
  /** Changes what a draft says besides its lines. */
  readonly update: (id: Id, input: RequestForQuotation.UpdateInput, version?: number) => Changed;
  /** Adds a line to a draft that no requisition asks for. */
  readonly addLine: (id: Id, input: RequestForQuotation.LineInput, version?: number) => Changed;
  /** Removes a line of a draft; one that a requisition asks for may be ordered again. */
  readonly removeLine: (id: Id, lineId: RequestForQuotation.LineId, version?: number) => Changed;
  /** Says that a draft goes to its suppliers: the host sends it on `purchasing.rfq.sent`. */
  readonly send: (id: Id, version?: number) => Changed;
  /**
   * Enters what a supplier quoted, in place of what they quoted for the same
   * lines before. One that was not asked is refused (`purchasing.not-invited`).
   */
  readonly quote: (id: Id, input: RequestForQuotation.QuoteInput, version?: number) => Changed;
  /**
   * The quotes for each line, the best first: by what one costs with its share
   * of the freight, in the request's currency at today's rates; then by lead
   * time; then by whom the product is bought of first.
   */
  readonly compare: (
    id: Id,
  ) => Effect.Effect<
    ReadonlyArray<RequestForQuotation.Comparison>,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound | BizError.BusinessRuleViolation,
    Parties.CallContext
  >;
  /**
   * Orders from the winners: one draft order for each supplier, currency and
   * destination, at the prices quoted. It takes `purchase-order:create` too.
   * With `shouldUpdateTerms`, the prices become the suppliers' terms, which
   * takes `supplier-product:create` and `:update`. A request that all of is
   * awarded is closed.
   *
   * Each order commits by itself. When one fails, those before it stay, and
   * calling again with the same lines orders the rest.
   */
  readonly award: (
    id: Id,
    input: RequestForQuotation.AwardInput,
  ) => Effect.Effect<
    ReadonlyArray<PurchaseOrder.PurchaseOrder>,
    PurchaseOrders.ChangeError,
    Parties.CallContext
  >;
  /** Closes a request; what a requisition asked for and nobody won may be ordered again. */
  readonly close: (id: Id, reason?: string, version?: number) => Changed;
  /** Archives a request that is closed: it changes no more until it is restored. */
  readonly archive: (id: Id, version?: number) => Changed;
  /** Restores an archived one. */
  readonly restore: (id: Id, version?: number) => Changed;
}

/**
 * The {@link RequestsForQuotation} service.
 *
 * @example
 * ```ts
 * import * as RequestsForQuotation from "@thomasfosterau/effect-biz/purchasing/RequestsForQuotation";
 *
 * console.log(RequestsForQuotation.actions.action("award")); // "request-for-quotation:award"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class RequestsForQuotation extends Context.Service<RequestsForQuotation, Service>()(
  "@effect-biz/purchasing/RequestsForQuotation/RequestsForQuotation",
) {}

/**
 * What a provider writes of {@link RequestsForQuotation}. It keeps the caller's permission in
 * its signature, as it reads parties and keeps suppliers' terms in the caller's name.
 */
export type Implementation = Service;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    const authorizeRequisition = authorizing(authorizer, PurchaseRequisitions.actions);
    const authorizeOrder = authorizing(authorizer, PurchaseOrders.actions);
    return {
      create: Effect.fn("RequestsForQuotation.create")(function* (raw) {
        const input = yield* validated(RequestForQuotation.CreateInput, raw);
        yield* authorize("create", "*");
        yield* Effect.forEach(
          input.requisitions ?? [],
          ({ id }) => authorizeRequisition("read", id),
          { concurrency: 1, discard: true },
        );
        return yield* provider.create(input);
      }),
      get: Effect.fn("RequestsForQuotation.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("RequestsForQuotation.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
      update: Effect.fn("RequestsForQuotation.update")(function* (id, raw, version) {
        const input = yield* validated(RequestForQuotation.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      addLine: Effect.fn("RequestsForQuotation.addLine")(function* (id, raw, version) {
        const input = yield* validated(RequestForQuotation.LineInput, raw);
        yield* authorize("update", id);
        return yield* provider.addLine(id, input, version);
      }),
      removeLine: Effect.fn("RequestsForQuotation.removeLine")(function* (id, lineId, version) {
        yield* authorize("update", id);
        return yield* provider.removeLine(id, lineId, version);
      }),
      send: Effect.fn("RequestsForQuotation.send")(function* (id, version) {
        yield* authorize("send", id);
        return yield* provider.send(id, version);
      }),
      quote: Effect.fn("RequestsForQuotation.quote")(function* (id, raw, version) {
        const input = yield* validated(RequestForQuotation.QuoteInput, raw);
        yield* authorize("quote", id);
        return yield* provider.quote(id, input, version);
      }),
      compare: Effect.fn("RequestsForQuotation.compare")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.compare(id);
      }),
      award: Effect.fn("RequestsForQuotation.award")(function* (id, raw) {
        const input = yield* validated(RequestForQuotation.AwardInput, raw);
        yield* authorize("award", id);
        yield* authorizeOrder("create", "*");
        return yield* provider.award(id, input);
      }),
      close: Effect.fn("RequestsForQuotation.close")(function* (id, raw, version) {
        const reason = raw === undefined ? undefined : yield* validated(Document.Text, raw);
        yield* authorize("close", id);
        return yield* provider.close(id, reason, version);
      }),
      archive: Effect.fn("RequestsForQuotation.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      restore: Effect.fn("RequestsForQuotation.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
    };
  });
