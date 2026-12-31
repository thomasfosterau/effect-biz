import * as BizError from "../../BizError.js";
import * as Entity from "../../Entity.js";
import * as Party from "../../party/Party.js";
import * as Decision from "@thomasfosterau/effect-domain/Decision";
import * as Type from "@thomasfosterau/effect-domain/Type";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as HashSet from "effect/HashSet";
import * as O from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Segment from "../Segment.js";
import * as SegmentEvent from "../SegmentEvent.js";

/** A segment as an effect-domain type and aggregate, with the events its commands record. */
export const entity = Entity.make(Segment.ENTITY, Segment.Segment, {
  events: [SegmentEvent.Updated, SegmentEvent.MembersChanged],
});

/** Changes a segment's own fields, and a dynamic one's criteria. */
export class Update extends Schema.TaggedClass<Update, { readonly brand: unique symbol }>()(
  "UpdateSegment",
  { input: Schema.toType(Segment.UpdateInput) },
) {}

/** Adds and removes a static segment's members: the additions last. */
export class ChangeMembers extends Schema.TaggedClass<
  ChangeMembers,
  { readonly brand: unique symbol }
>()("ChangeMembers", { add: Schema.Array(Party.PartyId), remove: Schema.Array(Party.PartyId) }) {}

/** Names the survivor in place of the members merged into it. */
export class Repoint extends Schema.TaggedClass<Repoint, { readonly brand: unique symbol }>()(
  "RepointSegment",
  { mergedIds: Schema.Array(Party.PartyId), survivorId: Party.PartyId },
) {}

/** Any of a segment's own commands. */
export type Command = Update | ChangeMembers | Repoint;

const inIdOrder = (ids: Iterable<Party.PartyId>): ReadonlyArray<Party.PartyId> =>
  Array.sort(ids, O.String);

/** The members after some leave and others join, and which did. */
const changed = (
  members: ReadonlyArray<Party.PartyId>,
  { add, remove }: Pick<ChangeMembers, "add" | "remove">,
) => {
  const before = HashSet.fromIterable(members);
  const after = HashSet.union(
    HashSet.difference(before, HashSet.fromIterable(remove)),
    HashSet.fromIterable(add),
  );
  return {
    partyIds: inIdOrder(after),
    added: inIdOrder(HashSet.difference(after, before)),
    removed: inIdOrder(HashSet.difference(before, after)),
  };
};

/** The decision that makes a static segment's members these. */
const settle = (
  segment: Type.Instance<typeof entity.type>,
  segmentId: Segment.SegmentId,
  { partyIds, added, removed }: ReturnType<typeof changed>,
) =>
  Array.isReadonlyArrayEmpty(added) && Array.isReadonlyArrayEmpty(removed)
    ? Decision.unchanged
    : Decision.accept(Type.patch(segment, { definition: new Segment.Static({ partyIds }) }), [
        SegmentEvent.MembersChanged.happened({ segmentId, added, removed }),
      ]);

/** A segment's aggregate, deciding every command of `./Segments`. */
export const aggregate = entity.aggregate
  .handles(Update, (segment, { input }, { id }) =>
    Effect.gen(function* () {
      const { fields } = segment;
      if (input.criteria !== undefined && Predicate.isTagged(fields.definition, "Static")) {
        return yield* new BizError.BusinessRuleViolation({
          code: "crm.segment-static",
          reason: "A static segment has members, not criteria",
        });
      }

      const next = {
        name: input.name ?? fields.name,
        description: input.description ?? fields.description,
        definition:
          input.criteria === undefined
            ? fields.definition
            : new Segment.Dynamic({ criteria: input.criteria }),
        requiresConsent: input.requiresConsent ?? fields.requiresConsent,
      };
      return Equal.equals(next, Struct.pick(fields, Struct.keys(next)))
        ? Decision.unchanged
        : Decision.accept(Type.patch(segment, next), [
            SegmentEvent.Updated.happened({ segmentId: id }),
          ]);
    }),
  )
  .handles(ChangeMembers, (segment, command, { id }) =>
    Effect.gen(function* () {
      const { definition } = segment.fields;
      if (!Predicate.isTagged(definition, "Static")) {
        return yield* new BizError.BusinessRuleViolation({
          code: "crm.segment-dynamic",
          reason: "A dynamic segment has criteria, not members",
        });
      }

      const next = changed(definition.partyIds, command);
      return next.partyIds.length > Segment.maxMembers
        ? yield* new BizError.BusinessRuleViolation({
            code: "crm.segment-full",
            reason: `A static segment holds at most ${Segment.maxMembers} parties`,
          })
        : settle(segment, id, next);
    }),
  )
  .handles(Repoint, (segment, { mergedIds, survivorId }, { id }) => {
    const { definition } = segment.fields;
    return Effect.succeed(
      Predicate.isTagged(definition, "Static") &&
        Array.some(mergedIds, (each) => definition.partyIds.includes(each))
        ? settle(
            segment,
            id,
            changed(definition.partyIds, { remove: mergedIds, add: [survivorId] }),
          )
        : Decision.unchanged,
    );
  });
