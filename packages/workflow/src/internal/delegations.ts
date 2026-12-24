import * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as Decision from "@thomasfosterau/effect-domain/Decision";
import * as Type from "@thomasfosterau/effect-domain/Type";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as ApprovalEvent from "../ApprovalEvent.js";
import * as Delegation from "../Delegation.js";

/** A delegation as an effect-domain type and aggregate, with the event its command records. */
export const entity = Entity.make(Delegation.ENTITY, Delegation.Delegation, {
  events: [ApprovalEvent.DelegationEnded],
});

/** Ends the delegation now, unless it is over by then. */
export class End extends Schema.TaggedClass<End, { readonly brand: unique symbol }>()(
  "EndApprovalDelegation",
  { now: Schema.DateTimeUtc },
) {}

/** A delegation's aggregate, deciding every command of `./Delegations`. */
export const aggregate = entity.aggregate.handles(End, (delegation, { now }, { id }) => {
  const { from, to, endsAt } = delegation.fields;
  return Effect.succeed(
    Option.exists(endsAt, DateTime.isLessThanOrEqualTo(now))
      ? Decision.unchanged
      : Decision.accept(Type.patch(delegation, { endsAt: Option.some(now) }), [
          ApprovalEvent.DelegationEnded.happened({ delegationId: id, from, to }),
        ]),
  );
});
