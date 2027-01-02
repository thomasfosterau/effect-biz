import * as Hr from "@thomasfosterau/effect-biz-orm/hr/Hr";
import * as HrSubscriber from "@thomasfosterau/effect-biz-orm/hr/HrSubscriber";
import * as ChecklistEvent from "@thomasfosterau/effect-biz/hr/ChecklistEvent";
import * as ChecklistTemplateEvent from "@thomasfosterau/effect-biz/hr/ChecklistTemplateEvent";
import * as ChecklistTemplates from "@thomasfosterau/effect-biz/hr/ChecklistTemplates";
import * as Checklists from "@thomasfosterau/effect-biz/hr/Checklists";
import * as DepartmentEvent from "@thomasfosterau/effect-biz/hr/DepartmentEvent";
import * as Departments from "@thomasfosterau/effect-biz/hr/Departments";
import * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as EmployeeEvent from "@thomasfosterau/effect-biz/hr/EmployeeEvent";
import * as Employees from "@thomasfosterau/effect-biz/hr/Employees";
import * as EmploymentContractEvent from "@thomasfosterau/effect-biz/hr/EmploymentContractEvent";
import * as EmploymentContracts from "@thomasfosterau/effect-biz/hr/EmploymentContracts";
import * as LeaveEntryEvent from "@thomasfosterau/effect-biz/hr/LeaveEntryEvent";
import * as LeaveLedger from "@thomasfosterau/effect-biz/hr/LeaveLedger";
import * as LeaveRequest from "@thomasfosterau/effect-biz/hr/LeaveRequest";
import * as LeaveRequestEvent from "@thomasfosterau/effect-biz/hr/LeaveRequestEvent";
import * as LeaveRequests from "@thomasfosterau/effect-biz/hr/LeaveRequests";
import * as LeaveTypeEvent from "@thomasfosterau/effect-biz/hr/LeaveTypeEvent";
import * as LeaveTypes from "@thomasfosterau/effect-biz/hr/LeaveTypes";
import * as PersonalRecordEvent from "@thomasfosterau/effect-biz/hr/PersonalRecordEvent";
import * as PersonalRecords from "@thomasfosterau/effect-biz/hr/PersonalRecords";
import * as PositionEvent from "@thomasfosterau/effect-biz/hr/PositionEvent";
import * as Positions from "@thomasfosterau/effect-biz/hr/Positions";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Module from "./Module.ts";

export const hr = Module.make({
  catalogues: [
    Employees.actions,
    EmploymentContracts.actions,
    PersonalRecords.actions,
    Departments.actions,
    Positions.actions,
    Checklists.actions,
    ChecklistTemplates.actions,
    LeaveLedger.actions,
    LeaveRequests.actions,
    LeaveTypes.actions,
  ],
  // Who works here, on what terms and under whom is for admins: it is personal, and
  // it decides who approves what somebody asks for.
  staff: [
    Departments.actions.action("read"),
    Departments.actions.action("list"),
    Positions.actions.action("read"),
    Positions.actions.action("list"),
  ],
  systems: [Hr.lookUp],
  trail: Array.flatten([
    DepartmentEvent.auditTrail,
    EmployeeEvent.auditTrail,
    EmploymentContractEvent.auditTrail,
    PersonalRecordEvent.auditTrail,
    PositionEvent.auditTrail,
    ChecklistEvent.auditTrail,
    ChecklistTemplateEvent.auditTrail,
    LeaveEntryEvent.auditTrail,
    LeaveRequestEvent.auditTrail,
    LeaveTypeEvent.auditTrail,
  ]),
  subscribers: Effect.all(
    [
      HrSubscriber.repointMerged,
      // Who starts and leaves gets the checklists for it.
      HrSubscriber.followEmployees,
      HrSubscriber.applyLeaveDecisions,
    ],
    { concurrency: 1 },
  ),
  numbered: [[Employee.documentType, "E-{#}"]],
  approved: [LeaveRequest.ENTITY],
});
