/**
 * The bills service, which a provider implements: enters what suppliers send,
 * and has it approved.
 *
 * A bill that matches what was ordered and received is approved at once. Who
 * approves any other is the company's approval policy for `Bill`, by what it
 * comes to with the tax. The provider's subscriber takes the decision back to
 * the bill.
 *
 * See {@link Bills} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import type * as Tenancy from "../Tenancy.js";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Document from "../purchasing/Document.js";
import * as Bill from "./Bill.js";

const verbs = ["create", "read", "list", "update", "submit", "dispute", "void"] as const;

/** What a caller may do with bills. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `Bill::"<id>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"bill", Verb> = Authorization.catalogue({
  resource: "bill",
  entityType: Bill.ENTITY,
  verbs,
});

/** What a command on a bill may fail with. */
export type ChangeError =
  | Parties.CommandError
  | BizError.AlreadyExists
  | BizError.BusinessRuleViolation;

type Changed = Effect.Effect<Bill.Bill, ChangeError, Parties.CallContext>;

/** The bills service's methods. A command given a `version` refuses any other. */
export interface Service {
  /**
   * Enters a bill or a credit note of a supplier's, as a draft of the current
   * company's. A number that the company has of that supplier already is
   * `AlreadyExists`, whatever its case and spaces, unless that one was voided.
   *
   * It reads the supplier, the orders it names, the payment terms and the tax
   * settings as the caller.
   */
  readonly create: (
    input: Bill.CreateInput,
  ) => Effect.Effect<Bill.Bill, ChangeError, Parties.CallContext | Tenancy.CompanyContext>;
  /** The one with this id. */
  readonly get: (
    id: Bill.BillId,
  ) => Effect.Effect<
    Bill.Bill,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
  /** One page of the tenant's that match. */
  readonly find: (
    query: Bill.BillQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<Bill.Bill>,
    BizError.Forbidden | BizError.Unavailable | BizError.ValidationError,
    Parties.CallContext
  >;
  /** Changes a draft. */
  readonly update: (id: Bill.BillId, input: Bill.UpdateInput, version?: number) => Changed;
  /**
   * Submits a draft, with its tax and exchange rate as they are now for its
   * day. A bill that is within the company's tolerances of what was ordered
   * and received is approved at once, and so is a credit note that is within
   * them of the return it names. Anything else, and a credit note that names
   * none, goes to the company's approval policy, which takes
   * `approval-request:request`.
   */
  readonly submit: (id: Bill.BillId, comment?: string, version?: number) => Changed;
  /** Makes a bill that waits for approval a draft again; what was asked for is withdrawn. */
  readonly revise: (id: Bill.BillId, version?: number) => Changed;
  /**
   * Says that the company disputes an approved bill, and why, so that whatever
   * pays it waits. It stays approved, and counts as before.
   */
  readonly dispute: (id: Bill.BillId, reason: string, version?: number) => Changed;
  /** Ends a dispute: the bill is right after all. A wrong one is voided instead. */
  readonly endDispute: (id: Bill.BillId, version?: number) => Changed;
  /**
   * Voids a bill, whether it was approved or not. It stays, counts for
   * nothing, and lets its number be entered again.
   */
  readonly void: (id: Bill.BillId, reason?: string, version?: number) => Changed;
}

/**
 * The {@link Bills} service.
 *
 * @example
 * ```ts
 * import * as Bills from "@thomasfosterau/effect-biz/bills/Bills";
 *
 * console.log(Bills.actions.action("submit")); // "bill:submit"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Bills extends Context.Service<Bills, Service>()("@effect-biz/bills/Bills/Bills") {}

/**
 * What a provider writes of {@link Bills}. It keeps the caller's permission in
 * its signature, as it reads other modules and asks for approval in the
 * caller's name.
 */
export type Implementation = Service;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      create: Effect.fn("Bills.create")(function* (raw) {
        const input = yield* validated(Bill.CreateInput, raw);
        yield* authorize("create", "*");
        return yield* provider.create(input);
      }),
      get: Effect.fn("Bills.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Bills.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
      update: Effect.fn("Bills.update")(function* (id, raw, version) {
        const input = yield* validated(Bill.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      submit: Effect.fn("Bills.submit")(function* (id, comment, version) {
        yield* authorize("submit", id);
        return yield* provider.submit(id, comment, version);
      }),
      revise: Effect.fn("Bills.revise")(function* (id, version) {
        yield* authorize("update", id);
        return yield* provider.revise(id, version);
      }),
      dispute: Effect.fn("Bills.dispute")(function* (id, raw, version) {
        const reason = yield* validated(Document.Text, raw);
        yield* authorize("dispute", id);
        return yield* provider.dispute(id, reason, version);
      }),
      endDispute: Effect.fn("Bills.endDispute")(function* (id, version) {
        yield* authorize("dispute", id);
        return yield* provider.endDispute(id, version);
      }),
      void: Effect.fn("Bills.void")(function* (id, reason, version) {
        yield* authorize("void", id);
        return yield* provider.void(id, reason, version);
      }),
    };
  });
