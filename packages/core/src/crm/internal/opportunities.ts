import * as BizError from "../../BizError.js";
import * as Entity from "../../Entity.js";
import * as Party from "../../party/Party.js";
import * as Decision from "@thomasfosterau/effect-domain/Decision";
import * as Type from "@thomasfosterau/effect-domain/Type";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Opportunity from "../Opportunity.js";
import * as OpportunityEvent from "../OpportunityEvent.js";
import * as Pipeline from "../Pipeline.js";

/** An opportunity as an effect-domain type and aggregate, with the events its commands record. */
export const entity = Entity.make(Opportunity.ENTITY, Opportunity.Opportunity, {
  events: [
    OpportunityEvent.Updated,
    OpportunityEvent.StageChanged,
    OpportunityEvent.Won,
    OpportunityEvent.Lost,
    OpportunityEvent.Reopened,
  ],
});

/** Edits an opportunity and moves it to a stage, which may be the one it is in; its contact has been settled and its extensions checked. */
export class Change extends Schema.TaggedClass<Change, { readonly brand: unique symbol }>()(
  "ChangeOpportunity",
  {
    input: Schema.toType(Opportunity.UpdateInput),
    stage: Schema.toType(Pipeline.Stage),
    at: Schema.DateTimeUtc,
    by: Schema.String,
  },
) {}

export class Close extends Schema.TaggedClass<Close, { readonly brand: unique symbol }>()(
  "CloseOpportunity",
  { status: Schema.Literals(["won", "lost"]), closing: Schema.toType(Opportunity.Closing) },
) {}

export class Reopen extends Schema.TaggedClass<Reopen, { readonly brand: unique symbol }>()(
  "ReopenOpportunity",
  { at: Schema.DateTimeUtc },
) {}

/** Notes that an activity about it was done. */
export class Touch extends Schema.TaggedClass<Touch, { readonly brand: unique symbol }>()(
  "TouchOpportunity",
  { at: Schema.DateTimeUtc },
) {}

/** Names the survivor wherever it names one of the parties merged into it. */
export class Repoint extends Schema.TaggedClass<Repoint, { readonly brand: unique symbol }>()(
  "RepointOpportunity",
  { mergedIds: Schema.Array(Party.PartyId), survivorId: Party.PartyId },
) {}

/** Any of an opportunity's own commands. */
export type Command = Change | Close | Reopen | Touch | Repoint;

/** The fields an update may change. */
const editable = [
  "name",
  "contactId",
  "owner",
  "value",
  "closeOn",
  "probability",
  "competitors",
  "productIds",
  "extensions",
] as const;

type Editable = Pick<Opportunity.Opportunity, (typeof editable)[number]>;

/** What an update makes of an opportunity's fields. */
const updated = (current: Editable, input: Opportunity.UpdateInput): Editable => ({
  name: input.name ?? current.name,
  contactId: input.contactId ?? current.contactId,
  owner: input.owner ?? current.owner,
  value: input.value ?? current.value,
  closeOn: input.closeOn ?? current.closeOn,
  probability: input.probability ?? current.probability,
  competitors: input.competitors ?? current.competitors,
  productIds: Array.dedupe(input.productIds ?? current.productIds),
  extensions: {
    ...Struct.omit(current.extensions, input.removeExtensions ?? []),
    ...input.extensions,
  },
});

/** What every event of an opportunity says. */
export const named = (
  opportunityId: Opportunity.OpportunityId,
  {
    companyId,
    partyId,
    pipelineId,
    stageId,
  }: Pick<Opportunity.Opportunity, "companyId" | "partyId" | "pipelineId" | "stageId">,
) => ({ opportunityId, companyId, partyId, pipelineId, stageId });

/** Refuses an opportunity that lacks what its stage requires, an issue for each field. */
export const checkRequired = (
  opportunity: Pick<Opportunity.Opportunity, Pipeline.RequiredField>,
  stage: Pipeline.Stage,
) => {
  const missing = Opportunity.missingFor(opportunity, stage);
  return Array.isReadonlyArrayNonEmpty(missing)
    ? Effect.fail(
        new BizError.ValidationError({
          issues: Array.map(
            missing,
            (field) =>
              new BizError.Issue({ path: [field], message: `Required in stage ${stage.name}` }),
          ),
        }),
      )
    : Effect.void;
};

/** Refuses a stage that takes no more opportunities. */
export const checkOpen = ({ isRetired, name }: Pipeline.Stage) =>
  isRetired
    ? Effect.fail(
        new BizError.BusinessRuleViolation({
          code: "crm.stage-retired",
          reason: `The stage ${name} takes no more opportunities`,
        }),
      )
    : Effect.void;

const refused = (id: string, from: Opportunity.Status, command: string) =>
  Effect.fail(new BizError.InvalidTransition({ entity: Opportunity.ENTITY, id, from, command }));

/** An opportunity's aggregate, deciding every command of `./Opportunities`. */
export const aggregate = entity.aggregate
  .handles(Change, (opportunity, { input, stage, at, by }, { id }) =>
    Effect.gen(function* () {
      const { fields } = opportunity;
      const isMoved = stage.id !== fields.stageId;
      if (fields.status !== "open") {
        return yield* refused(id, fields.status, isMoved ? "move" : "update");
      }
      if (isMoved) yield* checkOpen(stage);
      const next = updated(fields, input);
      const changed = Array.filter(editable, (field) => !Equal.equals(next[field], fields[field]));
      const isChanged = Array.isReadonlyArrayNonEmpty(changed);
      if (!isMoved && !isChanged) return Decision.unchanged;
      yield* checkRequired(next, stage);

      const names = named(id, { ...fields, stageId: stage.id });
      return Decision.accept(
        Type.patch(opportunity, {
          ...next,
          ...(isMoved && {
            stageId: stage.id,
            history: Array.append(
              fields.history,
              new Opportunity.StageEntry({ stageId: stage.id, at, by }),
            ),
            lastActivityAt: at,
          }),
        }),
        [
          ...(isChanged ? [OpportunityEvent.Updated.happened({ ...names, changed })] : []),
          ...(isMoved
            ? [OpportunityEvent.StageChanged.happened({ ...names, from: fields.stageId })]
            : []),
        ],
      );
    }),
  )
  .handles(Close, (opportunity, { status, closing }, { id }) => {
    const { fields } = opportunity;
    if (fields.status !== "open") {
      return refused(id, fields.status, status === "won" ? "win" : "lose");
    }
    const event = status === "won" ? OpportunityEvent.Won : OpportunityEvent.Lost;
    return Effect.succeed(
      Decision.accept(Type.patch(opportunity, { status, closing: Option.some(closing) }), [
        event.happened({ ...named(id, fields), value: fields.value, reason: closing.reason }),
      ]),
    );
  })
  .handles(Reopen, (opportunity, { at }, { id }) => {
    const { fields } = opportunity;
    return fields.status === "open"
      ? refused(id, fields.status, "reopen")
      : Effect.succeed(
          Decision.accept(
            Type.patch(opportunity, {
              status: "open",
              closing: Option.none(),
              lastActivityAt: at,
            }),
            [OpportunityEvent.Reopened.happened(named(id, fields))],
          ),
        );
  })
  .handles(Touch, (opportunity, { at }) => {
    const { status, lastActivityAt } = opportunity.fields;
    return Effect.succeed(
      status === "open" && DateTime.isGreaterThan(at, lastActivityAt)
        ? Decision.accept(Type.patch(opportunity, { lastActivityAt: at }))
        : Decision.unchanged,
    );
  })
  .handles(Repoint, (opportunity, { mergedIds, survivorId }, { id }) => {
    const settle = (partyId: Party.PartyId) => (mergedIds.includes(partyId) ? survivorId : partyId);
    const { fields } = opportunity;
    const next = {
      partyId: settle(fields.partyId),
      contactId: Option.map(fields.contactId, settle),
    };
    const changed = Array.filter(
      Struct.keys(next),
      (field) => !Equal.equals(next[field], fields[field]),
    );
    return Effect.succeed(
      Array.isReadonlyArrayNonEmpty(changed)
        ? Decision.accept(Type.patch(opportunity, next), [
            OpportunityEvent.Updated.happened({ ...named(id, { ...fields, ...next }), changed }),
          ])
        : Decision.unchanged,
    );
  });
