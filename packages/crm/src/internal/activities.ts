import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as Party from "@thomasfosterau/effect-biz-party/Party";
import * as Decision from "@thomasfosterau/effect-domain/Decision";
import * as Type from "@thomasfosterau/effect-domain/Type";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Eq from "effect/Equal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Activity from "../Activity.js";
import * as ActivityEvent from "../ActivityEvent.js";

/** An activity as an effect-domain type and aggregate, with the events its commands record. */
export const entity = Entity.make(Activity.ENTITY, Activity.Activity, {
  events: [
    ActivityEvent.Updated,
    ActivityEvent.Completed,
    ActivityEvent.Cancelled,
    ActivityEvent.Reopened,
    ActivityEvent.ReminderDue,
  ],
});

/** Edits an activity; its parties have been settled and its extensions checked. */
export class Update extends Schema.TaggedClass<Update, { readonly brand: unique symbol }>()(
  "UpdateActivity",
  { input: Schema.toType(Activity.UpdateInput) },
) {}

export class Complete extends Schema.TaggedClass<Complete, { readonly brand: unique symbol }>()(
  "CompleteActivity",
  { occurredAt: Schema.DateTimeUtc, body: Schema.Option(Schema.String) },
) {}

export class Cancel extends Schema.TaggedClass<Cancel, { readonly brand: unique symbol }>()(
  "CancelActivity",
  {},
) {}

export class Reopen extends Schema.TaggedClass<Reopen, { readonly brand: unique symbol }>()(
  "ReopenActivity",
  {},
) {}

/** Raises the reminder that is due by now; one already raised, or put off, changes nothing. */
export class Remind extends Schema.TaggedClass<Remind, { readonly brand: unique symbol }>()(
  "RemindOfActivity",
  { now: Schema.DateTimeUtc },
) {}

/** Takes parties away and adds others: what a merge, or a converted lead, does to its activities. */
export class Reassociate extends Schema.TaggedClass<
  Reassociate,
  { readonly brand: unique symbol }
>()("ReassociateActivity", {
  remove: Schema.Array(Party.PartyId),
  add: Schema.Array(Party.PartyId),
}) {}

/** Any of an activity's own commands. */
export type Command = Update | Complete | Cancel | Reopen | Remind | Reassociate;

/** The fields an update may change. */
const editable = [
  "type",
  "subject",
  "body",
  "occurredAt",
  "dueAt",
  "remindAt",
  "assignee",
  "partyIds",
  "attendees",
  "relatedTo",
  "extensions",
] as const;

type Editable = Pick<Activity.Activity, (typeof editable)[number]>;

/** What an update makes of an activity's fields. */
const updated = (activity: Editable, input: Activity.UpdateInput): Editable => ({
  type: input.type ?? activity.type,
  subject: input.subject ?? activity.subject,
  body: input.body ?? activity.body,
  occurredAt: Option.orElse(Option.fromUndefinedOr(input.occurredAt), () => activity.occurredAt),
  dueAt: input.dueAt ?? activity.dueAt,
  remindAt: input.remindAt ?? activity.remindAt,
  assignee: input.assignee ?? activity.assignee,
  partyIds: input.partyIds ?? activity.partyIds,
  attendees: input.attendees ?? activity.attendees,
  relatedTo: input.relatedTo ?? activity.relatedTo,
  extensions: {
    ...Struct.omit(activity.extensions, input.removeExtensions ?? []),
    ...input.extensions,
  },
});

/** Refuses an update of a time that the activity's status has none of. */
const checkTimes = (status: Activity.Status, input: Activity.UpdateInput) => {
  if (input.occurredAt !== undefined && status !== "done") {
    return Effect.fail(
      new BizError.BusinessRuleViolation({
        code: "crm.activity-not-done",
        reason: "Only an activity that is done has a time it happened",
      }),
    );
  }
  return (input.dueAt !== undefined || input.remindAt !== undefined) && status !== "planned"
    ? Effect.fail(
        new BizError.BusinessRuleViolation({
          code: "crm.activity-not-planned",
          reason: "Only a planned activity is due, or has a reminder",
        }),
      )
    : Effect.void;
};

/** What every event of an activity says. */
export const named = (
  activityId: Activity.ActivityId,
  { type, partyIds }: Pick<Activity.Activity, "type" | "partyIds">,
) => ({ activityId, type, partyIds });

const refused = (id: string, from: Activity.Status, command: string) =>
  Effect.fail(new BizError.InvalidTransition({ entity: Activity.ENTITY, id, from, command }));

/** An activity's aggregate, deciding every command of `./Activities`. */
export const aggregate = entity.aggregate
  .handles(Update, (activity, { input }, { id }) =>
    Effect.gen(function* () {
      const { fields } = activity;
      yield* checkTimes(fields.status, input);
      const next = updated(fields, input);
      const changed = Arr.filter(editable, (field) => !Eq.equals(next[field], fields[field]));
      return Arr.isReadonlyArrayNonEmpty(changed)
        ? Decision.accept(
            Type.patch(activity, {
              ...next,
              at: Activity.settledAt({ ...next, createdAt: fields.createdAt }),
            }),
            [ActivityEvent.Updated.happened({ ...named(id, next), changed })],
          )
        : Decision.unchanged;
    }),
  )
  .handles(Complete, (activity, { occurredAt, body }, { id }) => {
    const { fields } = activity;
    return fields.status === "planned"
      ? Effect.succeed(
          Decision.accept(
            Type.patch(activity, {
              status: "done",
              occurredAt: Option.some(occurredAt),
              at: occurredAt,
              remindAt: Option.none(),
              body: Option.orElse(body, () => fields.body),
            }),
            [ActivityEvent.Completed.happened(named(id, fields))],
          ),
        )
      : refused(id, fields.status, "complete");
  })
  .handles(Cancel, (activity, _, { id }) => {
    const { fields } = activity;
    return fields.status === "planned"
      ? Effect.succeed(
          Decision.accept(Type.patch(activity, { status: "cancelled", remindAt: Option.none() }), [
            ActivityEvent.Cancelled.happened(named(id, fields)),
          ]),
        )
      : refused(id, fields.status, "cancel");
  })
  .handles(Reopen, (activity, _, { id }) => {
    const { fields } = activity;
    const occurredAt = Option.none();
    return fields.status === "planned"
      ? refused(id, fields.status, "reopen")
      : Effect.succeed(
          Decision.accept(
            Type.patch(activity, {
              status: "planned",
              occurredAt,
              at: Activity.settledAt({ ...fields, occurredAt }),
            }),
            [ActivityEvent.Reopened.happened(named(id, fields))],
          ),
        );
  })
  .handles(Remind, (activity, { now }, { id }) => {
    const { fields } = activity;
    const { assignee, dueAt } = fields;
    return Effect.succeed(
      fields.status === "planned" &&
        Option.exists(fields.remindAt, DateTime.isLessThanOrEqualTo(now))
        ? Decision.accept(Type.patch(activity, { remindAt: Option.none() }), [
            ActivityEvent.ReminderDue.happened({ ...named(id, fields), assignee, dueAt }),
          ])
        : Decision.unchanged,
    );
  })
  .handles(Reassociate, (activity, { remove, add }, { id }) => {
    const { type, partyIds } = activity.fields;
    const next = Arr.dedupe([
      ...Arr.filter(partyIds, (partyId) => !remove.includes(partyId)),
      ...add,
    ]);
    return Effect.succeed(
      Eq.equals(next, partyIds)
        ? Decision.unchanged
        : Decision.accept(Type.patch(activity, { partyIds: next }), [
            ActivityEvent.Updated.happened({
              ...named(id, { type, partyIds: next }),
              changed: ["partyIds"],
            }),
          ]),
    );
  });
