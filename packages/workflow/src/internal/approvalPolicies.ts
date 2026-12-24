import * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as Decision from "@thomasfosterau/effect-domain/Decision";
import * as Type from "@thomasfosterau/effect-domain/Type";
import * as Effect from "effect/Effect";
import * as Eq from "effect/Equal";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as ApprovalEvent from "../ApprovalEvent.js";
import * as ApprovalPolicy from "../ApprovalPolicy.js";

/** A policy as an effect-domain type and aggregate, with the event its commands record. */
export const entity = Entity.make(ApprovalPolicy.ENTITY, ApprovalPolicy.Policy, {
  events: [ApprovalEvent.PolicyUpdated],
});

/** Sets the policy's rules, and whether it allows self-approval. */
export class Update extends Schema.TaggedClass<Update, { readonly brand: unique symbol }>()(
  "UpdateApprovalPolicy",
  { input: Schema.toType(ApprovalPolicy.UpdateInput) },
) {}

/** A policy's aggregate, deciding every command of `./ApprovalPolicies`. */
export const aggregate = entity.aggregate.handles(Update, (policy, { input }, { id }) => {
  const { companyId, documentType, ...rest } = policy.fields;
  const held = Struct.pick(rest, ["rules", "allowsSelfApproval"]);
  const next = { ...held, ...input };
  return Effect.succeed(
    Eq.equals(next, held)
      ? Decision.unchanged
      : Decision.accept(Type.patch(policy, next), [
          ApprovalEvent.PolicyUpdated.happened({ policyId: id, companyId, documentType }),
        ]),
  );
});
