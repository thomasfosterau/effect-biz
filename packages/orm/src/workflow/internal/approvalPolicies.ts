/** What `ApprovalPolicies` does, over the stores. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import { lifecycle, lifecycleTools, patched } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as ApprovalEvent from "@thomasfosterau/effect-biz/workflow/ApprovalEvent";
import type * as ApprovalPolicies from "@thomasfosterau/effect-biz/workflow/ApprovalPolicies";
import * as ApprovalPolicy from "@thomasfosterau/effect-biz/workflow/ApprovalPolicy";
import { refuse } from "@thomasfosterau/effect-biz/workflow/ProviderInternal";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { WorkflowStores } from "./stores.js";

const dependencies = Effect.all(
  { repository: WorkflowStores.from("policies"), tools: lifecycleTools },
  { concurrency: 1 },
);

const serviceOf = ({
  repository,
  tools,
}: Effect.Success<typeof dependencies>): ApprovalPolicies.Implementation => {
  const { transact, insert, change, generate, ...common } = lifecycle(tools, {
    entity: ApprovalPolicy.ENTITY,
    repository,
    events: {
      Created: ApprovalEvent.PolicyCreated,
      Updated: ApprovalEvent.PolicyUpdated,
      Archived: ApprovalEvent.PolicyArchived,
      Restored: ApprovalEvent.PolicyRestored,
    },
    payload: ({ id, companyId, documentType }: ApprovalPolicy.Policy) => ({
      policyId: id,
      companyId,
      documentType,
    }),
  });

  /** Refuses a second policy for a company's documents of one type. */
  const checkAlone = ({
    companyId,
    documentType,
  }: Pick<ApprovalPolicy.Policy, "companyId" | "documentType">) =>
    Effect.flatMap(
      repository.find({ eq: { companyId, documentType } }, { limit: 1 }),
      ({ items }) =>
        Array.isReadonlyArrayEmpty(items)
          ? Effect.void
          : refuse(
              "approval.policy-exists",
              `The company has a policy for ${documentType} already`,
            ),
    );

  return {
    ...common,
    create: Effect.fnUntraced(function* (input) {
      const id = yield* generate(ApprovalPolicy.PolicyId);
      const companyId = yield* Tenancy.currentCompany;
      const policy = new ApprovalPolicy.Policy({
        id,
        companyId,
        documentType: input.documentType,
        rules: input.rules,
        allowsSelfApproval: input.allowsSelfApproval ?? false,
        audit: yield* Audit.created,
      });
      return yield* transact(Effect.andThen(checkAlone(policy), insert(policy)));
    }),
    update: (id, input, version) =>
      change(id, Option.fromUndefinedOr(version), (current) =>
        Effect.succeed(new ApprovalPolicy.Policy(patched(current, input))),
      ),
    restore: (id, version) =>
      transact(Effect.tap(common.restore(id, version), (policy) => checkAlone(policy))),
  };
};

/** What `ApprovalPolicies` calls. */
export const approvalPolicies = Effect.map(dependencies, serviceOf);
