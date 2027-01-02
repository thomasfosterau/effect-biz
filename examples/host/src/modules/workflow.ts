import * as ApprovalEvent from "@thomasfosterau/effect-biz/workflow/ApprovalEvent";
import * as ApprovalPolicies from "@thomasfosterau/effect-biz/workflow/ApprovalPolicies";
import * as Approvals from "@thomasfosterau/effect-biz/workflow/Approvals";
import * as Delegations from "@thomasfosterau/effect-biz/workflow/Delegations";
import * as Module from "./Module.ts";

export const workflow = Module.make({
  catalogues: [Approvals.actions, Delegations.actions, ApprovalPolicies.actions],
  staff: Module.every([Approvals.actions, Delegations.actions]),
  trail: ApprovalEvent.auditTrail,
});
