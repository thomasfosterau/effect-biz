import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as Decision from "@thomasfosterau/effect-domain/Decision";
import * as Type from "@thomasfosterau/effect-domain/Type";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Eq from "effect/Equal";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Schema from "effect/Schema";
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

/** Takes in the changes of a party merged into this one: a withdrawal by either stands. */
export class Absorb extends Schema.TaggedClass<Absorb, { readonly brand: unique symbol }>()(
  "AbsorbConsent",
  {
    status: Consent.Status,
    basis: Schema.Option(Consent.Basis),
    changes: Schema.Array(Schema.toType(Consent.Change)),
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

const byTime = O.mapInput(DateTime.Order, ({ at }: Consent.Change) => at);

/** The state a party's own changes, oldest first, leave it in. */
export const stateOf = (changes: Arr.NonEmptyReadonlyArray<Consent.Change>): State => {
  const { status, basis } = Arr.lastNonEmpty(changes);
  return { status, basis, changes };
};

/** The state of two parties' changes made one: withdrawn if either is, else on the better basis. */
export const combined = (left: State, right: State): State => {
  const changes = Arr.sort(Arr.dedupe([...left.changes, ...right.changes]), byTime);
  const states = [left, right];
  return Arr.some(states, ({ status }) => status === "withdrawn")
    ? { status: "withdrawn", basis: Option.none(), changes }
    : {
        status: "granted",
        basis: Arr.some(states, ({ basis }) => Option.contains(basis, "express"))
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
  const last = Arr.last(current.changes);
  return (
    (wasExpress && Option.contains(basis, "inferred")) ||
    (Eq.equals(current.basis, basis) &&
      Option.exists(last, (each) => Eq.equals(each.wordingVersion, wordingVersion)))
  );
};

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
          Decision.accept(Type.patch(consent, stateOf(Arr.append(changes, change))), [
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
  .handles(Absorb, (consent, absorbed) => {
    const { partyId, channel, status, basis } = consent.fields;
    const next = combined(consent.fields, absorbed);
    if (Eq.equals(next.changes, consent.fields.changes)) return Effect.succeed(Decision.unchanged);
    const isSame = next.status === status && Eq.equals(next.basis, basis);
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
