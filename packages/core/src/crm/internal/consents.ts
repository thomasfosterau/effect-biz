import * as BizError from "../../BizError.js";
import * as Entity from "../../Entity.js";
import * as Decision from "@thomasfosterau/effect-domain/Decision";
import * as Type from "@thomasfosterau/effect-domain/Type";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Consent from "../Consent.js";
import * as ConsentEvent from "../ConsentEvent.js";

/** A consent as an effect-domain type and aggregate, with the event its commands record. */
export const entity = Entity.make(Consent.ENTITY, Consent.Consent, {
  events: [ConsentEvent.Changed],
});

/** Grants or withdraws. */
export class Apply extends Schema.TaggedClass<Apply, { readonly brand: unique symbol }>()(
  "ApplyConsentChange",
  { change: Schema.toType(Consent.Change) },
) {}

/** Adds changes made at other times than now. */
export class Record extends Schema.TaggedClass<Record, { readonly brand: unique symbol }>()(
  "RecordConsentChanges",
  { changes: Schema.NonEmptyArray(Schema.toType(Consent.Change)) },
) {}

/** Takes in the changes of a party merged into this one: a withdrawal by either stands. */
export class Absorb extends Schema.TaggedClass<Absorb, { readonly brand: unique symbol }>()(
  "AbsorbConsent",
  {
    status: Consent.Status,
    basis: Schema.Option(Consent.Basis),
    changes: Schema.Array(Schema.toType(Consent.Change)),
    at: Schema.DateTimeUtc,
    by: Schema.String,
  },
) {}

/** What a consent holds of its party's choice. */
type State = Pick<Consent.Consent, "status" | "basis" | "changes">;

/** The source of a change a merge of parties made. */
export const MERGE_SOURCE = "party-merge";

/** A stored consent's state. */
export const stateOfConsent = ({ status, basis, changes }: Consent.Consent): State => ({
  status,
  basis,
  changes,
});

/** By time, and a withdrawal after a grant made at the same moment. */
const byTime = O.combine(
  O.mapInput(DateTime.Order, ({ at }: Consent.Change) => at),
  O.mapInput(O.String, ({ status }: Consent.Change) => status),
);

/** Whether two changes are one: whoever recorded it. */
const isSameChange = (left: Consent.Change, right: Consent.Change): boolean =>
  Equal.equals(Struct.omit(left, ["by"]), Struct.omit(right, ["by"]));

/** The change of some, oldest first, that a party's consent rests on: inferred consent neither ends a withdrawal nor weakens express consent. */
const decidingOf = (changes: Array.NonEmptyReadonlyArray<Consent.Change>): Consent.Change =>
  Array.reduce(Array.tailNonEmpty(changes), Array.headNonEmpty(changes), (current, next) =>
    Option.contains(next.basis, "inferred") && !Option.contains(current.basis, "inferred")
      ? current
      : next,
  );

/** What is left of some changes, in the order they were made and each once, with the one they rest on. */
export const recorded = (changes: Array.NonEmptyReadonlyArray<Consent.Change>) => {
  const ordered = Array.sort(Array.dedupeWith(changes, isSameChange), byTime);
  const deciding = decidingOf(ordered);
  const { status, basis } = deciding;
  return { state: { status, basis, changes: ordered }, deciding };
};

/** The state a party's own changes, oldest first, leave it in. */
const stateOf = (changes: Array.NonEmptyReadonlyArray<Consent.Change>): State => {
  const { status, basis } = Array.lastNonEmpty(changes);
  return { status, basis, changes };
};

/** The state of two parties' changes made one: withdrawn if either is, else on the better basis. */
export const combined = (left: State, right: State): State => {
  const changes = Array.sort(Array.dedupe([...left.changes, ...right.changes]), byTime);
  const states = [left, right];
  return Array.some(states, ({ status }) => status === "withdrawn")
    ? { status: "withdrawn", basis: Option.none(), changes }
    : {
        status: "granted",
        basis: Array.some(states, ({ basis }) => Option.contains(basis, "express"))
          ? Option.some("express")
          : left.basis,
        changes,
      };
};

/** Whether a change says nothing new: the same again, or an inferred grant of what was granted expressly. */
const isRepeated = (current: State, { status, basis, wordingVersion }: Consent.Change): boolean => {
  if (current.status !== status) return false;
  if (status === "withdrawn") return true;
  const wasExpress = Option.contains(current.basis, "express");
  const last = Array.last(current.changes);
  return (
    (wasExpress && Option.contains(basis, "inferred")) ||
    (Equal.equals(current.basis, basis) &&
      Option.exists(last, (each) => Equal.equals(each.wordingVersion, wordingVersion)))
  );
};

/**
 * A state's changes, and the withdrawal a merge left it with when its last
 * change does not say so: whatever was agreed before the merge does not end it.
 */
export const withMerge = (
  state: State,
  { at, by }: Pick<Consent.Change, "at" | "by">,
): State["changes"] =>
  state.status === "withdrawn" &&
  Option.exists(Array.last(state.changes), ({ status }) => status === "granted")
    ? Array.append(
        state.changes,
        new Consent.Change({
          status: "withdrawn",
          basis: Option.none(),
          source: MERGE_SOURCE,
          wordingVersion: Option.none(),
          at,
          by,
        }),
      )
    : state.changes;

/** A consent's aggregate, deciding every command of `./Consents`. */
export const aggregate = entity.aggregate
  .handles(Apply, (consent, { change }) => {
    const { partyId, channel, status, changes } = consent.fields;
    if (isRepeated(consent.fields, change)) return Effect.succeed(Decision.unchanged);
    return status === "withdrawn" && Option.contains(change.basis, "inferred")
      ? Effect.fail(
          new BizError.BusinessRuleViolation({
            code: "crm.consent-withdrawn",
            reason: "Consent that was withdrawn is given again only expressly",
          }),
        )
      : Effect.succeed(
          Decision.accept(Type.patch(consent, stateOf(Array.append(changes, change))), [
            ConsentEvent.Changed.happened({
              partyId,
              channel,
              status: change.status,
              basis: change.basis,
              source: change.source,
            }),
          ]),
        );
  })
  .handles(Record, (consent, { changes }) => {
    const { partyId, channel, status, basis } = consent.fields;
    // A merge recorded before it left a change of its own is taken to have been just after the last one.
    const stored = Option.match(Array.last(consent.fields.changes), {
      onNone: () => consent.fields.changes,
      onSome: (last) => withMerge(consent.fields, last),
    });
    const { state, deciding } = recorded(Array.appendAll(stored, changes));
    if (state.changes.length === stored.length) return Effect.succeed(Decision.unchanged);
    const isSame = state.status === status && Equal.equals(state.basis, basis);
    return Effect.succeed(
      Decision.accept(
        Type.patch(consent, state),
        isSame
          ? []
          : [
              ConsentEvent.Changed.happened({
                partyId,
                channel,
                status: state.status,
                basis: state.basis,
                source: deciding.source,
              }),
            ],
      ),
    );
  })
  .handles(Absorb, (consent, absorbed) => {
    const { partyId, channel, status, basis } = consent.fields;
    const both = combined(consent.fields, absorbed);
    if (Equal.equals(both.changes, consent.fields.changes))
      return Effect.succeed(Decision.unchanged);
    const next = { ...both, changes: withMerge(both, absorbed) };
    const isSame = next.status === status && Equal.equals(next.basis, basis);
    return Effect.succeed(
      Decision.accept(
        Type.patch(consent, next),
        isSame
          ? []
          : [
              ConsentEvent.Changed.happened({
                partyId,
                channel,
                status: next.status,
                basis: next.basis,
                source: MERGE_SOURCE,
              }),
            ],
      ),
    );
  });
