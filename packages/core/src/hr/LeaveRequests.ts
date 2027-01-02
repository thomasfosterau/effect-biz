/**
 * The leave request service, which a provider implements: employees ask for
 * leave, and whoever approves it says so through workflow's approvals.
 *
 * Who approves one is the company's approval policy for `LeaveRequest`, such
 * as the manager of whoever asks.
 *
 * See {@link LeaveRequests} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import type { CallContext, CommandError } from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Page from "../Page.js";
import type * as Provider from "../Provider.js";
import type * as Tenancy from "../Tenancy.js";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as LeaveLedger from "./LeaveLedger.js";
import * as LeaveRequest from "./LeaveRequest.js";

/** What a caller may do with employees' requests. */
export type Verb = "request" | "cancel" | "read" | "list" | "confirm" | "calendar";

/**
 * The actions this service authorises, on `LeaveAccount::"<employee id>"`, or
 * on `"*"` for everybody's, for the host's `AuthorizationModel`. So a policy
 * can let people ask for their own.
 */
export const actions: Authorization.Catalogue<"leave-request", Verb> = Authorization.catalogue({
  resource: "leave-request",
  entityType: LeaveLedger.ENTITY,
  verbs: ["request", "cancel", "read", "list", "confirm", "calendar"],
});

/** What a command gives. */
type Changed = Effect.Effect<
  LeaveRequest.LeaveRequest,
  CommandError | BizError.BusinessRuleViolation,
  CallContext
>;

/** The leave request service's methods. */
export interface Service {
  /**
   * Drafts a request. The days that leave is taken for are worked out from
   * the contract's hours on each, without public holidays. A day that no
   * contract covers is refused (`hr.leave-outside-contract`), and so are a
   * part of a day that is not worked for so long
   * (`hr.leave-request-part-day`) and days of which none is worked
   * (`hr.leave-request-empty`).
   */
  readonly create: (input: LeaveRequest.CreateInput) => Changed;
  /** Changes a draft, and works its days out again. */
  readonly update: (
    id: LeaveRequest.LeaveRequestId,
    input: LeaveRequest.UpdateInput,
    version?: number,
  ) => Changed;
  /**
   * Works a draft's days out again and submits it. It is approved at once
   * when the company's policy asks for nobody.
   *
   * Leave that is not there, without what other requests wait for, is refused
   * (`hr.leave-short`), noted in `shortBy`, or let through, as the leave type
   * says. Days of another request that was submitted are refused
   * (`hr.leave-request-overlap`), but for parts of a day that fit together.
   *
   * It takes `approval-request:request` too. The manager that a policy means
   * is the caller's, so have people submit their own.
   */
  readonly submit: (id: LeaveRequest.LeaveRequestId, version?: number) => Changed;
  /** Makes a request that was submitted or rejected a draft again, and withdraws what waits for approval. */
  readonly revise: (id: LeaveRequest.LeaveRequestId, version?: number) => Changed;
  /** Gives a request up, unless it was paid. What an approval took from the balance is given back. */
  readonly cancel: (id: LeaveRequest.LeaveRequestId, version?: number) => Changed;
  /** Says that payroll paid approved leave: it can't be given up any more. */
  readonly confirm: (
    id: LeaveRequest.LeaveRequestId,
    input?: LeaveRequest.ConfirmInput,
    version?: number,
  ) => Changed;
  /** One request. */
  readonly get: (
    id: LeaveRequest.LeaveRequestId,
  ) => Effect.Effect<
    LeaveRequest.LeaveRequest,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    CallContext
  >;
  /**
   * One page of the tenant's requests that match. It takes
   * `leave-request:list` on each of the query's `employeeIds`, or on
   * everybody's where it names none.
   */
  readonly find: (
    query: LeaveRequest.LeaveRequestQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<LeaveRequest.LeaveRequest>,
    BizError.Forbidden | BizError.Unavailable | BizError.ValidationError,
    CallContext
  >;
  /**
   * Who of the current company is away when, by approved leave, without what
   * leave it is: by the first day, for a roster or a team's calendar. It
   * takes `leave-request:calendar`.
   */
  readonly calendar: (
    input: LeaveRequest.CalendarInput,
  ) => Effect.Effect<
    ReadonlyArray<LeaveRequest.Absence>,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound | BizError.ValidationError,
    CallContext | Tenancy.CompanyContext
  >;
}

/**
 * The {@link LeaveRequests} service.
 *
 * @example
 * ```ts
 * import * as LeaveRequests from "@thomasfosterau/effect-biz/hr/LeaveRequests";
 *
 * console.log(LeaveRequests.actions.action("request")); // "leave-request:request"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class LeaveRequests extends Context.Service<LeaveRequests, Service>()(
  "@effect-biz/hr/LeaveRequests/LeaveRequests",
) {}

/** The commands that ask for approval, or take that back, as the caller. */
type Asking = "submit" | "revise" | "cancel";

/**
 * What a provider writes of {@link LeaveRequests}. What asks for approval
 * keeps the caller's permission in its signature, as it does so in the
 * caller's name.
 */
export type Implementation = Provider.Methods<Omit<Service, Asking>> & Pick<Service, Asking>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    /** The request, for a caller who may do this with its employee's. Who may not for anybody learns nothing of an id. */
    const allowed = (verb: Verb, id: LeaveRequest.LeaveRequestId) =>
      provider.get(id).pipe(
        Effect.tapErrorTag("NotFound", () => authorize(verb, "*")),
        Effect.tap(({ employeeId }) => authorize(verb, employeeId)),
      );
    return {
      create: Effect.fn("LeaveRequests.create")(function* (raw) {
        const input = yield* validated(LeaveRequest.CreateInput, raw);
        yield* authorize("request", input.employeeId);
        return yield* provider.create(input);
      }),
      update: Effect.fn("LeaveRequests.update")(function* (id, raw, version) {
        const input = yield* validated(LeaveRequest.UpdateInput, raw);
        yield* allowed("request", id);
        return yield* provider.update(id, input, version);
      }),
      submit: Effect.fn("LeaveRequests.submit")(function* (id, version) {
        yield* allowed("request", id);
        return yield* provider.submit(id, version);
      }),
      revise: Effect.fn("LeaveRequests.revise")(function* (id, version) {
        yield* allowed("request", id);
        return yield* provider.revise(id, version);
      }),
      cancel: Effect.fn("LeaveRequests.cancel")(function* (id, version) {
        yield* allowed("cancel", id);
        return yield* provider.cancel(id, version);
      }),
      confirm: Effect.fn("LeaveRequests.confirm")(function* (id, raw = {}, version) {
        const input = yield* validated(LeaveRequest.ConfirmInput, raw);
        yield* allowed("confirm", id);
        return yield* provider.confirm(id, input, version);
      }),
      get: Effect.fn("LeaveRequests.get")(function* (id) {
        return yield* allowed("read", id);
      }),
      find: Effect.fn("LeaveRequests.find")(function* (query, request) {
        const { employeeIds: whose = [] } = query;
        yield* Effect.forEach(
          Array.isReadonlyArrayNonEmpty(whose) ? Array.dedupe(whose) : ["*"],
          (each) => authorize("list", each),
          { concurrency: 1, discard: true },
        );
        return yield* provider.find(query, request);
      }),
      calendar: Effect.fn("LeaveRequests.calendar")(function* (raw) {
        const input = yield* validated(LeaveRequest.CalendarInput, raw);
        yield* authorize("calendar", "*");
        return yield* provider.calendar(input);
      }),
    };
  });
