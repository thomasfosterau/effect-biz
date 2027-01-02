import * as ApprovalEvent from "@thomasfosterau/effect-biz/workflow/ApprovalEvent";
import * as ApprovalPolicies from "@thomasfosterau/effect-biz/workflow/ApprovalPolicies";
import * as Approvals from "@thomasfosterau/effect-biz/workflow/Approvals";
import * as Delegations from "@thomasfosterau/effect-biz/workflow/Delegations";
import * as Processes from "@thomasfosterau/effect-biz/workflow/Processes";
import * as Module from "./Module.ts";

export const workflow = Module.make({
  catalogues: [Approvals.actions, Delegations.actions, ApprovalPolicies.actions, Processes.actions],
  staff: Module.every([Approvals.actions, Delegations.actions, Processes.actions]),
  trail: ApprovalEvent.auditTrail,
});
