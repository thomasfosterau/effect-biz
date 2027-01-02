/** What `Activities` does, over the stores. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import { survivorOf } from "../../party/internal/reads.js";
import { PartyStores } from "../../party/internal/stores.js";
import { CrmStores } from "./stores.js";
import type * as Activities from "@thomasfosterau/effect-biz/crm/Activities";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Activity from "@thomasfosterau/effect-biz/crm/Activity";
import * as ActivityEvent from "@thomasfosterau/effect-biz/crm/ActivityEvent";
import { ActivityCommands as Commands } from "@thomasfosterau/effect-biz/crm/ProviderInternal";
import { everyPage } from "@thomasfosterau/effect-biz/ProviderInternal";

const dependencies = Effect.all(
  {
    activities: CrmStores.from("activities"),
    parties: PartyStores.from("parties"),
    unitOfWork: Effect.service(UnitOfWork.UnitOfWork),
    recorder: Effect.service(EventRecorder.EventRecorder),
    registry: Effect.service(Extension.ExtensionRegistry),
    ids: Effect.service(Id.IdGenerator),
  },
  { concurrency: 1 },
);

/** What an activity holds that entering one settles by whether it has happened. */
type Settled = Pick<Activity.Activity, "status" | "occurredAt" | "dueAt" | "remindAt" | "assignee">;

const providerOf = ({
  activities,
  parties,
  unitOfWork,
  recorder,
  registry,
  ids,
}: Effect.Success<typeof dependencies>): Activities.Implementation => {
  const transact = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    UnitOfWork.within(unitOfWork, effect);

  /** The parties to store for those named: each one's survivor, once. */
  const survivorsOf = (partyIds: ReadonlyArray<Party.PartyId>) =>
    Effect.map(
      Effect.forEach(
        Array.dedupe(partyIds),
        (id) => Effect.map(survivorOf(parties, id), (party) => party.id),
        { concurrency: 1 },
      ),
      Array.dedupe,
    );

  /** Runs an activity's own command; the caller opens the transaction. */
  const execute = (id: Activity.ActivityId, command: Commands.Command, version?: number) =>
    activities
      .execute(Commands.aggregate, id, command, version)
      .pipe(
        Effect.provideService(EventRecorder.EventRecorder, recorder),
        Effect.catchTag("AlreadyExists", Effect.die),
      );

  /** One command that no business rule refuses, in its own transaction. */
  const change = (id: Activity.ActivityId, command: Commands.Command, version?: number) =>
    transact(execute(id, command, version)).pipe(
      Effect.catchTag("BusinessRuleViolation", Effect.die),
    );

  /** Stores an activity and records its event. */
  const enter = Effect.fnUntraced(function* (
    event: typeof ActivityEvent.Logged | typeof ActivityEvent.Planned,
    input: Activity.LogInput | Activity.PlanInput,
    settled: Settled,
  ) {
    const id = yield* Effect.provideService(Id.generate(Activity.ActivityId), Id.IdGenerator, ids);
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
    log: Effect.fnUntraced(function* (input) {
      return yield* enter(ActivityEvent.Logged, input, {
        status: "done",
        occurredAt: Option.some(input.occurredAt ?? (yield* DateTime.now)),
        dueAt: Option.none(),
        remindAt: Option.none(),
        assignee: Option.none(),
      });
    }),
    plan: Effect.fnUntraced(function* (input) {
      return yield* enter(ActivityEvent.Planned, input, {
        status: "planned",
        occurredAt: Option.none(),
        dueAt: Option.fromUndefinedOr(input.dueAt),
        remindAt: Option.fromUndefinedOr(input.remindAt),
        assignee: Option.fromUndefinedOr(input.assignee),
      });
    }),
    get: Effect.fnUntraced(function* (id) {
      return yield* activities.get(id);
    }),
    find: Effect.fnUntraced(function* (query, request) {
      yield* registry.checkConditions(Activity.ENTITY, query.extensions);
      return yield* activities.find(query, request);
    }),
    update: Effect.fnUntraced(function* (id, input, version) {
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
    complete: Effect.fnUntraced(function* (id, input = {}, version) {
      const occurredAt = input.occurredAt ?? (yield* DateTime.now);
      const body = Option.fromUndefinedOr(input.body);
      return yield* change(id, new Commands.Complete({ occurredAt, body }), version);
    }),
    cancel: Effect.fnUntraced(function* (id, version) {
      return yield* change(id, new Commands.Cancel(), version);
    }),
    reopen: Effect.fnUntraced(function* (id, version) {
      return yield* change(id, new Commands.Reopen(), version);
    }),
    archive: Effect.fnUntraced(function* (id, version) {
      return yield* setArchived("archive", id, version);
    }),
    restore: Effect.fnUntraced(function* (id, version) {
      return yield* setArchived("restore", id, version);
    }),
    raiseReminders: Effect.gen(function* () {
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

/** The provider of `Activities`. */
export const activities = Effect.map(dependencies, providerOf);
