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

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import type * as Parties from "@thomasfosterau/effect-biz-party/Parties";
import type * as Party from "@thomasfosterau/effect-biz-party/Party";
import * as PartyRepository from "@thomasfosterau/effect-biz-party/PartyRepository";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Activity from "./Activity.js";
import * as ActivityEvent from "./ActivityEvent.js";
import * as ActivityRepository from "./ActivityRepository.js";
import * as Commands from "./internal/activities.js";
import { everyPage } from "./internal/pages.js";
import { authorizing, validated } from "./internal/service.js";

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
    query: ActivityRepository.ActivityQuery,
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
  "@effect-biz-crm/Activities/Activities",
) {}

const dependencies = Effect.all(
  {
    activities: Effect.service(ActivityRepository.ActivityRepository),
    parties: Effect.service(PartyRepository.PartyRepository),
    unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
    recorder: Effect.service(EventRecorder.EventRecorder),
    registry: Effect.service(Extension.ExtensionRegistry),
    ids: Effect.service(Id.IdGenerator),
    authorizer: Effect.service(Auth.Authorizer.Authorizer),
  },
  { concurrency: 1 },
);

/** What an activity holds that entering one settles by whether it has happened. */
type Settled = Pick<Activity.Activity, "status" | "occurredAt" | "dueAt" | "remindAt" | "assignee">;

const serviceOf = ({
  activities,
  parties,
  unitOfWork,
  recorder,
  registry,
  ids,
  authorizer,
}: Effect.Success<typeof dependencies>): Service => {
  const authorize = authorizing(authorizer, actions);

  const transact = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    UnitOfWork.within(unitOfWork, effect);

  /** The parties to store for those named: each one's survivor, once. */
  const survivorsOf = (partyIds: ReadonlyArray<Party.PartyId>) =>
    Effect.map(
      Effect.forEach(
        Arr.dedupe(partyIds),
        (id) => Effect.map(PartyRepository.survivorOf(parties, id), (party) => party.id),
        { concurrency: 1 },
      ),
      Arr.dedupe,
    );

  /** Runs an activity's own command; the caller has authorised it and opens the transaction. */
  const execute = (id: Activity.ActivityId, command: Commands.Command, version?: number) =>
    activities
      .execute(Commands.aggregate, id, command, version)
      .pipe(
        Effect.provideService(EventRecorder.EventRecorder, recorder),
        Effect.catchTag("AlreadyExists", Effect.die),
      );

  /** One command that no business rule refuses, authorised as an update and in its own transaction. */
  const change = (id: Activity.ActivityId, command: Commands.Command, version?: number) =>
    Effect.andThen(authorize("update", id), transact(execute(id, command, version))).pipe(
      Effect.catchTag("BusinessRuleViolation", Effect.die),
    );

  /** Stores an activity and records its event. */
  const enter = Effect.fnUntraced(function* (
    event: typeof ActivityEvent.Logged | typeof ActivityEvent.Planned,
    input: Activity.LogInput | Activity.PlanInput,
    settled: Settled,
  ) {
    const id = yield* Effect.provideService(Id.generate(Activity.ActivityId), Id.IdGenerator, ids);
    yield* authorize("create", id);
    const extensions = yield* registry.validate(Activity.ENTITY, input.extensions ?? {});
    return yield* transact(
      Effect.gen(function* () {
        const audit = yield* Audit.created;
        const activity = new Activity.Activity({
          ...settled,
          id,
          type: input.type,
          subject: input.subject,
          body: Option.fromUndefinedOr(input.body),
          at: Activity.settledAt({ ...settled, createdAt: audit.createdAt }),
          partyIds: yield* survivorsOf(input.partyIds ?? []),
          attendees: input.attendees ?? [],
          relatedTo: input.relatedTo ?? [],
          extensions,
          audit,
        });
        yield* activities.insert(activity).pipe(Effect.catchTag("AlreadyExists", Effect.die));
        yield* recorder.record(
          event.of({
            aggregate: { kind: Activity.ENTITY, id, version: audit.version },
            payload: {
              ...Commands.named(id, activity),
              extensions: registry.publishable(Activity.ENTITY, extensions),
            },
          }),
        );
        return activity;
      }),
    );
  });

  const setArchived = Effect.fnUntraced(function* (
    verb: "archive" | "restore",
    id: Activity.ActivityId,
    version?: number,
  ) {
    yield* authorize(verb, id);
    return yield* transact(
      Effect.gen(function* () {
        const current = version ?? (yield* activities.get(id)).audit.version;
        const activity = yield* activities[verb](id, current);
        const event = verb === "archive" ? ActivityEvent.Archived : ActivityEvent.Restored;
        yield* recorder.record(
          event.of({
            aggregate: { kind: Activity.ENTITY, id, version: activity.audit.version },
            payload: Commands.named(id, activity),
          }),
        );
        return activity;
      }),
    );
  });

  return {
    log: Effect.fn("Activities.log")(function* (raw) {
      const input = yield* validated(Activity.LogInput, raw);
      return yield* enter(ActivityEvent.Logged, input, {
        status: "done",
        occurredAt: Option.some(input.occurredAt ?? (yield* DateTime.now)),
        dueAt: Option.none(),
        remindAt: Option.none(),
        assignee: Option.none(),
      });
    }),
    plan: Effect.fn("Activities.plan")(function* (raw) {
      const input = yield* validated(Activity.PlanInput, raw);
      return yield* enter(ActivityEvent.Planned, input, {
        status: "planned",
        occurredAt: Option.none(),
        dueAt: Option.fromUndefinedOr(input.dueAt),
        remindAt: Option.fromUndefinedOr(input.remindAt),
        assignee: Option.fromUndefinedOr(input.assignee),
      });
    }),
    get: Effect.fn("Activities.get")(function* (id) {
      yield* authorize("read", id);
      return yield* activities.get(id);
    }),
    find: Effect.fn("Activities.find")(function* (query, request) {
      yield* authorize("list", "*");
      yield* registry.checkConditions(Activity.ENTITY, query.extensions);
      return yield* activities.find(query, request);
    }),
    update: Effect.fn("Activities.update")(function* (id, raw, version) {
      const input = yield* validated(Activity.UpdateInput, raw);
      yield* authorize("update", id);
      const { extensions, partyIds, ...rest } = input;
      const checked =
        extensions === undefined
          ? {}
          : { extensions: yield* registry.validate(Activity.ENTITY, extensions) };
      return yield* transact(
        Effect.gen(function* () {
          const settled = partyIds === undefined ? {} : { partyIds: yield* survivorsOf(partyIds) };
          const command = new Commands.Update({ input: { ...rest, ...checked, ...settled } });
          return yield* execute(id, command, version);
        }),
      );
    }),
    complete: Effect.fn("Activities.complete")(function* (id, raw = {}, version) {
      const input = yield* validated(Activity.CompleteInput, raw);
      const occurredAt = input.occurredAt ?? (yield* DateTime.now);
      const body = Option.fromUndefinedOr(input.body);
      return yield* change(id, new Commands.Complete({ occurredAt, body }), version);
    }),
    cancel: Effect.fn("Activities.cancel")(function* (id, version) {
      return yield* change(id, new Commands.Cancel(), version);
    }),
    reopen: Effect.fn("Activities.reopen")(function* (id, version) {
      return yield* change(id, new Commands.Reopen(), version);
    }),
    archive: Effect.fn("Activities.archive")(function* (id, version) {
      return yield* setArchived("archive", id, version);
    }),
    restore: Effect.fn("Activities.restore")(function* (id, version) {
      return yield* setArchived("restore", id, version);
    }),
    raiseReminders: Effect.gen(function* () {
      yield* authorize("remind", "*");
      const now = yield* DateTime.now;
      const due = yield* everyPage((request) =>
        activities.find({ remindBy: now, eq: { status: "planned" } }, request),
      );
      yield* Effect.forEach(due, ({ id }) => transact(execute(id, new Commands.Remind({ now }))), {
        concurrency: 1,
        discard: true,
      });
      return due.length;
    }).pipe(
      Effect.catchTag("BusinessRuleViolation", Effect.die),
      Effect.withSpan("Activities.raiseReminders"),
    ),
  };
};

/**
 * The {@link Activities} service.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Auth from "@thomasfosterau/effect-auth";
 * import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
 * import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
 * import * as Extension from "@thomasfosterau/effect-biz/Extension";
 * import * as Id from "@thomasfosterau/effect-biz/Id";
 * import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
 * import * as PartyRepository from "@thomasfosterau/effect-biz-party/PartyRepository";
 * import * as Activities from "@thomasfosterau/effect-biz-crm/Activities";
 * import * as ActivityRepository from "@thomasfosterau/effect-biz-crm/ActivityRepository";
 *
 * const program = Effect.gen(function* () {
 *   const activities = yield* Activities.Activities;
 *   const { id } = yield* activities.plan({
 *     type: "call",
 *     subject: "Ask how the trial went",
 *     assignee: { type: "User", id: "u1" },
 *   });
 *   const { status } = yield* activities.complete(id, { body: "They want to buy." });
 *   return status;
 * });
 *
 * const layer = Activities.layer.pipe(
 *   Layer.provide([
 *     ActivityRepository.layerMemory,
 *     PartyRepository.layerMemory,
 *     UnitOfWork.layerMemory,
 *     EventRecorder.layer.pipe(Layer.provide(Outbox.layerMemory)),
 *     Extension.layerEmpty,
 *     Authorization.layerPermissive, // allows everything: give your own policies instead
 *   ]),
 *   Layer.provide(Id.layer),
 * );
 *
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(layer),
 *     Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
 *     Authorization.withActor(),
 *     Auth.System.provide("example"),
 *   ),
 * ).then(console.log); // "done"
 * ```
 */
export const layer: Layer.Layer<
  Activities,
  never,
  Effect.Services<typeof dependencies>
> = Layer.effect(Activities, Effect.map(dependencies, serviceOf));
