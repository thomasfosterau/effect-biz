/**
 * The activity service: logging what staff did, planning what they are to
 * do, and raising the reminders.
 *
 * Each command validates its input, asks effect-auth's `Authorizer` (one of
 * {@link actions}), and commits its change and its event (`./ActivityEvent`)
 * in one unit of work.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Provider from "../Provider.js";
import * as Authorization from "../Authorization.js";
import * as BizError from "../BizError.js";
import type * as Page from "../Page.js";
import type * as Parties from "../party/Parties.js";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Activity from "./Activity.js";
import { authorizing, validated } from "../internal/service.js";

/** The verbs of {@link actions}. */
export type Verb = "create" | "read" | "list" | "update" | "archive" | "restore" | "remind";

/** The actions this service authorises, on `Activity::"<id>"` or `Activity::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"activity", Verb> = Authorization.catalogue({
  resource: "activity",
  entityType: Activity.ENTITY,
  verbs: ["create", "read", "list", "update", "archive", "restore", "remind"],
});

/** The errors of entering an activity. */
type CreateError =
  | BizError.Forbidden
  | BizError.Unavailable
  | BizError.ValidationError
  | BizError.NotFound
  | BizError.ConcurrencyConflict;

/** The activity service's shape. A party merged into another is stored as its survivor. */
export interface Service {
  /** Records something that happened. */
  readonly log: (
    input: Activity.LogInput,
  ) => Effect.Effect<Activity.Activity, CreateError, Parties.CallContext>;
  /** Records something to do. */
  readonly plan: (
    input: Activity.PlanInput,
  ) => Effect.Effect<Activity.Activity, CreateError, Parties.CallContext>;
  /** The activity with this id, archived or not. */
  readonly get: (
    id: Activity.ActivityId,
  ) => Effect.Effect<
    Activity.Activity,
    BizError.Forbidden | BizError.Unavailable | BizError.NotFound,
    Parties.CallContext
  >;
  /** One page of the activities that match: somebody's tasks, those due, those about a lead. */
  readonly find: (
    query: Activity.ActivityQuery,
    request?: Page.Request,
  ) => Effect.Effect<
    Page.Page<Activity.Activity>,
    BizError.Forbidden | BizError.Unavailable | BizError.ValidationError,
    Parties.CallContext
  >;
  /**
   * Changes the activity. Only one that is planned is due or has a reminder
   * (`crm.activity-not-planned`), and only one that is done has a time it
   * happened (`crm.activity-not-done`).
   */
  readonly update: (
    id: Activity.ActivityId,
    input: Activity.UpdateInput,
    version?: number,
  ) => Effect.Effect<
    Activity.Activity,
    Parties.CommandError | BizError.BusinessRuleViolation,
    Parties.CallContext
  >;
  /** Marks a planned activity done, and says what came of it. */
  readonly complete: (
    id: Activity.ActivityId,
    input?: Activity.CompleteInput,
    version?: number,
  ) => Effect.Effect<Activity.Activity, Parties.CommandError, Parties.CallContext>;
  /** Marks a planned activity as not to be done. */
  readonly cancel: (
    id: Activity.ActivityId,
    version?: number,
  ) => Effect.Effect<Activity.Activity, Parties.CommandError, Parties.CallContext>;
  /** Plans again an activity that was done or cancelled; its reminder is not set again. */
  readonly reopen: (
    id: Activity.ActivityId,
    version?: number,
  ) => Effect.Effect<Activity.Activity, Parties.CommandError, Parties.CallContext>;
  /** Archives an activity entered by mistake: `find` and the timeline leave it out. */
  readonly archive: (
    id: Activity.ActivityId,
    version?: number,
  ) => Effect.Effect<Activity.Activity, Parties.CommandError, Parties.CallContext>;
  /** Restores an archived activity. */
  readonly restore: (
    id: Activity.ActivityId,
    version?: number,
  ) => Effect.Effect<Activity.Activity, Parties.CommandError, Parties.CallContext>;
  /**
   * Records `crm.activity.reminder-due` for each planned activity whose
   * reminder has come, once each, and returns how many. For the host to call
   * on a schedule, for each tenant; its own subscriber sends the
   * notifications. It takes `activity:remind` on `Activity::"*"`.
   */
  readonly raiseReminders: Effect.Effect<number, Parties.CommandError, Parties.CallContext>;
}

/**
 * The activity service.
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Activities extends Context.Service<Activities, Service>()(
  "@effect-biz/crm/Activities/Activities",
) {}

/**
 * What a provider writes of the service: its methods, called only by those who may, with input that was checked.
 */
export type Implementation = Provider.Methods<Service>;

/**
 * The service over a provider, which validates each input and asks the
 * `Authorizer` before it calls it.
 */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      log: Effect.fn("Activities.log")(function* (raw) {
        const input = yield* validated(Activity.LogInput, raw);
        yield* authorize("create", "*");
        return yield* provider.log(input);
      }),
      plan: Effect.fn("Activities.plan")(function* (raw) {
        const input = yield* validated(Activity.PlanInput, raw);
        yield* authorize("create", "*");
        return yield* provider.plan(input);
      }),
      get: Effect.fn("Activities.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      find: Effect.fn("Activities.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
      update: Effect.fn("Activities.update")(function* (id, raw, version) {
        const input = yield* validated(Activity.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      complete: Effect.fn("Activities.complete")(function* (id, raw = {}, version) {
        const input = yield* validated(Activity.CompleteInput, raw);
        yield* authorize("update", id);
        return yield* provider.complete(id, input, version);
      }),
      cancel: Effect.fn("Activities.cancel")(function* (id, version) {
        yield* authorize("update", id);
        return yield* provider.cancel(id, version);
      }),
      reopen: Effect.fn("Activities.reopen")(function* (id, version) {
        yield* authorize("update", id);
        return yield* provider.reopen(id, version);
      }),
      archive: Effect.fn("Activities.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      restore: Effect.fn("Activities.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
      raiseReminders: Effect.andThen(authorize("remind", "*"), provider.raiseReminders).pipe(
        Effect.withSpan("Activities.raiseReminders"),
      ),
    };
  });
