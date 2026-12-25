/**
 * The requisitions service: what somebody asks the company to buy, and having
 * it approved.
 *
 * Who approves one is the company's approval policy for
 * `PurchaseRequisition`, by its estimated total, its department and cost
 * centre, and the categories of what it asks for. The provider's
 * subscriber takes the decision back to it. An approved one is bought through
 * `./PurchaseOrders`, or priced first through `./RequestsForQuotation`.
 *
 * See {@link PurchaseRequisitions} for an example.
 *
 * @module
 */

import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import * as Tenancy from "../Tenancy.js";
import * as Document from "./Document.js";
import * as PurchaseRequisition from "./PurchaseRequisition.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

const verbs = [
  "create",
  "read",
  "list",
  "update",
  "submit",
  "close",
  "archive",
  "restore",
] as const;

/** What a caller may do with requisitions. */
export type Verb = (typeof verbs)[number];

/**
 * The actions this service authorises, on `PurchaseRequisition::"<id>"` or
 * `PurchaseRequisition::"*"`, for the host's `AuthorizationModel`.
 */
export const actions: Authorization.Catalogue<"purchase-requisition", Verb> =
  Authorization.catalogue({
    resource: "purchase-requisition",
    entityType: PurchaseRequisition.ENTITY,
    verbs,
  });

/** What a list may fail with. */
export type FindError = BizError.Forbidden | BizError.Unavailable | BizError.ValidationError;

/** What a command on something stored may fail with. */
export type ChangeError = Parties.CommandError | BizError.BusinessRuleViolation;

type Id = PurchaseRequisition.PurchaseRequisitionId;

type Changed = Effect.Effect<
  PurchaseRequisition.PurchaseRequisition,
  ChangeError,
  Parties.CallContext
>;

/** The requisitions service's shape. A command given a `version` refuses any other. */
export interface Service {
  /** Drafts a requisition of the current company's, for whoever calls. */
  readonly create: (
    input: PurchaseRequisition.CreateInput,
  ) => Effect.Effect<
    PurchaseRequisition.PurchaseRequisition,
    ChangeError,
    Parties.CallContext | Tenancy.CompanyContext
  >;
  /** The one with this id. */
  readonly get: (
    id: Id,
  ) => Effect.Effect<
    PurchaseRequisition.PurchaseRequisition,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
  /** One page of the tenant's that match. */
  readonly find: (
    query: PurchaseRequisition.PurchaseRequisitionQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<PurchaseRequisition.PurchaseRequisition>,
    FindError,
    Parties.CallContext
  >;
  /** Changes what a draft says besides its lines. */
  readonly update: (id: Id, input: PurchaseRequisition.UpdateInput, version?: number) => Changed;
  /** Adds a line to a draft. */
  readonly addLine: (id: Id, input: PurchaseRequisition.LineInput, version?: number) => Changed;
  /** Changes a line of a draft. */
  readonly updateLine: (
    id: Id,
    lineId: PurchaseRequisition.LineId,
    input: PurchaseRequisition.LineUpdate,
    version?: number,
  ) => Changed;
  /** Removes a line of a draft. */
  readonly removeLine: (id: Id, lineId: PurchaseRequisition.LineId, version?: number) => Changed;
  /**
   * Submits a draft for approval. It takes `approval-request:request` too, and
   * is approved at once when the company's policy asks for nobody. Every line
   * needs an estimate (`purchasing.no-estimate`), as the policy goes by what
   * they come to.
   */
  readonly submit: (id: Id, comment?: string, version?: number) => Changed;
  /**
   * Makes a requisition that was submitted, approved or rejected a draft
   * again, and withdraws what waits for approval. It is refused once
   * something was done about a line (`purchasing.already-sourced`).
   */
  readonly revise: (id: Id, version?: number) => Changed;
  /** Closes a requisition: nothing more is bought for it. */
  readonly close: (id: Id, reason?: string, version?: number) => Changed;
  /** Archives a requisition that is a draft or is over: it changes no more until it is restored. */
  readonly archive: (id: Id, version?: number) => Changed;
  /** Restores an archived one. */
  readonly restore: (id: Id, version?: number) => Changed;
}

/**
 * The {@link PurchaseRequisitions} service.
 *
 * @example
 * ```ts
 * import * as PurchaseRequisitions from "@thomasfosterau/effect-biz/purchasing/PurchaseRequisitions";
 *
 * console.log(PurchaseRequisitions.actions.action("submit")); // "purchase-requisition:submit"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class PurchaseRequisitions extends Context.Service<PurchaseRequisitions, Service>()(
  "@effect-biz/purchasing/PurchaseRequisitions/PurchaseRequisitions",
) {}

/**
 * What a provider writes of {@link PurchaseRequisitions}. It keeps the caller's permission in
 * its signature, as it asks for approval in the caller's name.
 */
export type Implementation = Service;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      create: Effect.fn("PurchaseRequisitions.create")(function* (raw) {
        const input = yield* validated(PurchaseRequisition.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      get: Effect.fn("PurchaseRequisitions.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("PurchaseRequisitions.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
      update: Effect.fn("PurchaseRequisitions.update")(function* (id, raw, version) {
        const input = yield* validated(PurchaseRequisition.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      addLine: Effect.fn("PurchaseRequisitions.addLine")(function* (id, raw, version) {
        const input = yield* validated(PurchaseRequisition.LineInput, raw);
        yield* authorize("update", id);
        return yield* provider.addLine(id, input, version);
      }),
      updateLine: Effect.fn("PurchaseRequisitions.updateLine")(
        function* (id, lineId, raw, version) {
          const input = yield* validated(PurchaseRequisition.LineUpdate, raw);
          yield* authorize("update", id);
          return yield* provider.updateLine(id, lineId, input, version);
        },
      ),
      removeLine: Effect.fn("PurchaseRequisitions.removeLine")(function* (id, lineId, version) {
        yield* authorize("update", id);
        return yield* provider.removeLine(id, lineId, version);
      }),
      submit: Effect.fn("PurchaseRequisitions.submit")(function* (id, comment, version) {
        yield* authorize("submit", id);
        return yield* provider.submit(id, comment, version);
      }),
      revise: Effect.fn("PurchaseRequisitions.revise")(function* (id, version) {
        yield* authorize("update", id);
        return yield* provider.revise(id, version);
      }),
      close: Effect.fn("PurchaseRequisitions.close")(function* (id, raw, version) {
        const reason = raw === undefined ? undefined : yield* validated(Document.Text, raw);
        yield* authorize("close", id);
        return yield* provider.close(id, reason, version);
      }),
      archive: Effect.fn("PurchaseRequisitions.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      restore: Effect.fn("PurchaseRequisitions.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
    };
  });
