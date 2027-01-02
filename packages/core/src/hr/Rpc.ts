/**
 * Employees, departments and positions over `effect/rpc`: the same commands
 * and queries as over HTTP.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as Api from "../Api.js";
import * as Audit from "../Audit.js";
import * as Checklist from "./Checklist.js";
import * as ChecklistTemplate from "./ChecklistTemplate.js";
import * as Department from "./Department.js";
import * as Employee from "./Employee.js";
import * as EmploymentContract from "./EmploymentContract.js";
import * as FinalPay from "./FinalPay.js";
import * as Internal from "./internal/api.js";
import * as PersonalRecord from "./PersonalRecord.js";
import * as Position from "./Position.js";
import * as TaxNumber from "./TaxNumber.js";

const error = Api.Errors;

const success = Employee.Employee;

const id = Employee.EmployeeId;

/** The version the caller read, or none to change whatever is stored. */
const version = Schema.optionalKey(Audit.Version);

const contract = {
  id: EmploymentContract.EmploymentContractId,
  success: EmploymentContract.EmploymentContract,
};

const template = {
  id: ChecklistTemplate.ChecklistTemplateId,
  success: ChecklistTemplate.ChecklistTemplate,
};

const checklist = { id: Checklist.ChecklistId, success: Checklist.Checklist };

/** Which task of a checklist, and the version that the caller read. */
const task = { id: checklist.id, taskId: Checklist.ChecklistTaskId, version };

/** Every command and query of HR's services, but for `TaxNumbers`. */
export const HrRpcs = RpcGroup.make(
  Rpc.make("employee.hire", { payload: Employee.HireInput, success, error }),
  Rpc.make("employee.get", { payload: { id }, success, error }),
  Rpc.make("employee.list", {
    payload: Internal.SearchEmployees,
    success: Api.page(success),
    error,
  }),
  Rpc.make("employee.update", {
    payload: { id, input: Employee.UpdateInput, version },
    success,
    error,
  }),
  Rpc.make("employee.assign", {
    payload: { id, input: Employee.AssignInput, version },
    success,
    error,
  }),
  Rpc.make("employee.terminate", {
    payload: { id, input: Employee.TerminateInput, version },
    success,
    error,
  }),
  Rpc.make("employee.reinstate", { payload: { id, version }, success, error }),
  Rpc.make("employee.managers", { payload: { id }, success: Schema.Array(success), error }),
  Rpc.make("employee.reports", { payload: { id }, success: Schema.Array(success), error }),
  Rpc.make("employee.archive", { payload: { id, version }, success, error }),
  Rpc.make("employee.restore", { payload: { id, version }, success, error }),
  Rpc.make("personal-record.get", {
    payload: { id },
    success: Schema.OptionFromNullOr(PersonalRecord.PersonalRecord),
    error,
  }),
  Rpc.make("personal-record.set", {
    payload: { id, input: PersonalRecord.SetInput, version },
    success: PersonalRecord.PersonalRecord,
    error,
  }),
  Rpc.make("employee.final-pay", { payload: { id }, success: FinalPay.FinalPay, error }),
  Rpc.make("contract.start", {
    payload: EmploymentContract.StartInput,
    success: contract.success,
    error,
  }),
  Rpc.make("contract.get", { payload: { id: contract.id }, success: contract.success, error }),
  Rpc.make("contract.list", {
    payload: Internal.SearchContracts,
    success: Api.page(contract.success),
    error,
  }),
  Rpc.make("contract.segments", {
    payload: EmploymentContract.BetweenInput,
    success: Schema.Array(EmploymentContract.Segment),
    error,
  }),
  Rpc.make("contract.vary", {
    payload: { id: contract.id, input: EmploymentContract.VaryInput, version },
    success: contract.success,
    error,
  }),
  Rpc.make("contract.end", {
    payload: { id: contract.id, input: EmploymentContract.EndInput, version },
    success: contract.success,
    error,
  }),
  Rpc.make("contract.reopen", {
    payload: { id: contract.id, version },
    success: contract.success,
    error,
  }),
  Rpc.make("contract.archive", {
    payload: { id: contract.id, version },
    success: contract.success,
    error,
  }),
  Rpc.make("contract.restore", {
    payload: { id: contract.id, version },
    success: contract.success,
    error,
  }),
  Rpc.make("checklist-template.create", {
    payload: ChecklistTemplate.CreateInput,
    success: template.success,
    error,
  }),
  Rpc.make("checklist-template.get", {
    payload: { id: template.id },
    success: template.success,
    error,
  }),
  Rpc.make("checklist-template.list", {
    payload: Internal.ListTemplates,
    success: Api.page(template.success),
    error,
  }),
  Rpc.make("checklist-template.update", {
    payload: { id: template.id, input: ChecklistTemplate.UpdateInput, version },
    success: template.success,
    error,
  }),
  Rpc.make("checklist-template.archive", {
    payload: { id: template.id, version },
    success: template.success,
    error,
  }),
  Rpc.make("checklist-template.restore", {
    payload: { id: template.id, version },
    success: template.success,
    error,
  }),
  Rpc.make("checklist.start", {
    payload: Checklist.StartInput,
    success: checklist.success,
    error,
  }),
  Rpc.make("checklist.get", { payload: { id: checklist.id }, success: checklist.success, error }),
  Rpc.make("checklist.list", {
    payload: Internal.SearchChecklists,
    success: Api.page(checklist.success),
    error,
  }),
  Rpc.make("checklist.complete-task", {
    payload: { ...task, input: Checklist.CompleteInput },
    success: checklist.success,
    error,
  }),
  Rpc.make("checklist.waive-task", { payload: task, success: checklist.success, error }),
  Rpc.make("checklist.reopen-task", { payload: task, success: checklist.success, error }),
  Rpc.make("checklist.cancel", {
    payload: { id: checklist.id, version },
    success: checklist.success,
    error,
  }),
  Rpc.make("department.create", {
    payload: Department.CreateInput,
    success: Department.Department,
    error,
  }),
  Rpc.make("department.get", {
    payload: { id: Department.DepartmentId },
    success: Department.Department,
    error,
  }),
  Rpc.make("department.list", {
    payload: Internal.ListDepartments,
    success: Api.page(Department.Department),
    error,
  }),
  Rpc.make("department.update", {
    payload: { id: Department.DepartmentId, input: Department.UpdateInput, version },
    success: Department.Department,
    error,
  }),
  Rpc.make("department.archive", {
    payload: { id: Department.DepartmentId, version },
    success: Department.Department,
    error,
  }),
  Rpc.make("department.restore", {
    payload: { id: Department.DepartmentId, version },
    success: Department.Department,
    error,
  }),
  Rpc.make("position.create", { payload: Position.CreateInput, success: Position.Position, error }),
  Rpc.make("position.get", {
    payload: { id: Position.PositionId },
    success: Position.Position,
    error,
  }),
  Rpc.make("position.list", {
    payload: Internal.ListPositions,
    success: Api.page(Position.Position),
    error,
  }),
  Rpc.make("position.update", {
    payload: { id: Position.PositionId, input: Position.UpdateInput, version },
    success: Position.Position,
    error,
  }),
  Rpc.make("position.archive", {
    payload: { id: Position.PositionId, version },
    success: Position.Position,
    error,
  }),
  Rpc.make("position.restore", {
    payload: { id: Position.PositionId, version },
    success: Position.Position,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("hr.")
  .middleware(Api.RpcContext);

/**
 * The handlers of {@link HrRpcs}, over the module's services.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import { RpcServer } from "effect/rpc";
 * import * as Api from "@thomasfosterau/effect-biz/Api";
 * import * as HrRpc from "@thomasfosterau/effect-biz/hr/Rpc";
 *
 * // Give it the services, a protocol, and an `Api.RequestContext` of your own
 * // that names the caller's principal.
 * export const Server = RpcServer.layer(HrRpc.HrRpcs).pipe(
 *   Layer.provide(HrRpc.layer),
 *   Layer.provide(Api.layerRpc),
 * );
 *
 * console.log(HrRpc.HrRpcs.requests.has("hr.employee.hire")); // true
 * ```
 */
export const layer = HrRpcs.toLayer({
  "hr.employee.hire": (input) => Internal.withEmployees((employees) => employees.hire(input)),
  "hr.employee.get": (payload) => Internal.withEmployees((employees) => employees.get(payload.id)),
  "hr.employee.list": Internal.findEmployees,
  "hr.employee.update": (payload) =>
    Internal.withEmployees((employees) =>
      employees.update(payload.id, payload.input, payload.version),
    ),
  "hr.employee.assign": (payload) =>
    Internal.withEmployees((employees) =>
      employees.assign(payload.id, payload.input, payload.version),
    ),
  "hr.employee.terminate": (payload) =>
    Internal.withEmployees((employees) =>
      employees.terminate(payload.id, payload.input, payload.version),
    ),
  "hr.employee.reinstate": (payload) =>
    Internal.withEmployees((employees) => employees.reinstate(payload.id, payload.version)),
  "hr.employee.archive": (payload) =>
    Internal.withEmployees((employees) => employees.archive(payload.id, payload.version)),
  "hr.employee.restore": (payload) =>
    Internal.withEmployees((employees) => employees.restore(payload.id, payload.version)),
  "hr.employee.managers": (payload) =>
    Internal.withEmployees((employees) => employees.managersOf(payload.id)),
  "hr.employee.reports": (payload) =>
    Internal.withEmployees((employees) => employees.reportsOf(payload.id)),
  "hr.personal-record.get": (payload) =>
    Internal.withPersonalRecords((records) => records.get(payload.id)),
  "hr.personal-record.set": (payload) =>
    Internal.withPersonalRecords((records) =>
      records.set(payload.id, payload.input, payload.version),
    ),
  "hr.employee.final-pay": (payload) =>
    Internal.withEmployees((employees) => employees.finalPay(payload.id)),
  "hr.contract.start": (payload) => Internal.withContracts((contracts) => contracts.start(payload)),
  "hr.contract.get": (payload) => Internal.withContracts((contracts) => contracts.get(payload.id)),
  "hr.contract.segments": (payload) =>
    Internal.withContracts((contracts) => contracts.between(payload)),
  "hr.contract.vary": (payload) =>
    Internal.withContracts((contracts) =>
      contracts.vary(payload.id, payload.input, payload.version),
    ),
  "hr.contract.end": (payload) =>
    Internal.withContracts((contracts) =>
      contracts.end(payload.id, payload.input, payload.version),
    ),
  "hr.contract.reopen": (payload) =>
    Internal.withContracts((contracts) => contracts.reopen(payload.id, payload.version)),
  "hr.contract.archive": (payload) =>
    Internal.withContracts((contracts) => contracts.archive(payload.id, payload.version)),
  "hr.contract.restore": (payload) =>
    Internal.withContracts((contracts) => contracts.restore(payload.id, payload.version)),
  "hr.contract.list": Internal.findContracts,
  "hr.checklist-template.create": (payload) =>
    Internal.withTemplates((templates) => templates.create(payload)),
  "hr.checklist-template.get": (payload) =>
    Internal.withTemplates((templates) => templates.get(payload.id)),
  "hr.checklist-template.update": (payload) =>
    Internal.withTemplates((templates) =>
      templates.update(payload.id, payload.input, payload.version),
    ),
  "hr.checklist-template.archive": (payload) =>
    Internal.withTemplates((templates) => templates.archive(payload.id, payload.version)),
  "hr.checklist-template.restore": (payload) =>
    Internal.withTemplates((templates) => templates.restore(payload.id, payload.version)),
  "hr.checklist-template.list": Internal.findTemplates,
  "hr.checklist.start": (payload) =>
    Internal.withChecklists((checklists) => checklists.start(payload)),
  "hr.checklist.get": (payload) =>
    Internal.withChecklists((checklists) => checklists.get(payload.id)),
  "hr.checklist.complete-task": (payload) =>
    Internal.withChecklists((checklists) =>
      checklists.complete(payload.id, payload.taskId, payload.input, payload.version),
    ),
  "hr.checklist.waive-task": (payload) =>
    Internal.withChecklists((checklists) =>
      checklists.waive(payload.id, payload.taskId, payload.version),
    ),
  "hr.checklist.reopen-task": (payload) =>
    Internal.withChecklists((checklists) =>
      checklists.reopen(payload.id, payload.taskId, payload.version),
    ),
  "hr.checklist.cancel": (payload) =>
    Internal.withChecklists((checklists) => checklists.cancel(payload.id, payload.version)),
  "hr.checklist.list": Internal.findChecklists,
  "hr.department.create": (input) =>
    Internal.withDepartments((departments) => departments.create(input)),
  "hr.department.get": (payload) =>
    Internal.withDepartments((departments) => departments.get(payload.id)),
  "hr.department.list": Internal.findDepartments,
  "hr.department.update": (payload) =>
    Internal.withDepartments((departments) =>
      departments.update(payload.id, payload.input, payload.version),
    ),
  "hr.department.archive": (payload) =>
    Internal.withDepartments((departments) => departments.archive(payload.id, payload.version)),
  "hr.department.restore": (payload) =>
    Internal.withDepartments((departments) => departments.restore(payload.id, payload.version)),
  "hr.position.create": (input) => Internal.withPositions((positions) => positions.create(input)),
  "hr.position.get": (payload) => Internal.withPositions((positions) => positions.get(payload.id)),
  "hr.position.list": Internal.findPositions,
  "hr.position.update": (payload) =>
    Internal.withPositions((positions) =>
      positions.update(payload.id, payload.input, payload.version),
    ),
  "hr.position.archive": (payload) =>
    Internal.withPositions((positions) => positions.archive(payload.id, payload.version)),
  "hr.position.restore": (payload) =>
    Internal.withPositions((positions) => positions.restore(payload.id, payload.version)),
});

/**
 * Every command and query of `TaxNumbers`, in a group of its own: merge it in
 * only where the host keeps tax numbers, and wants them to be read and written
 * over RPC.
 */
export const TaxNumberRpcs = RpcGroup.make(
  Rpc.make("tax-number.get", {
    payload: { id },
    success: Schema.OptionFromNullOr(TaxNumber.TaxNumber),
    error,
  }),
  Rpc.make("tax-number.reveal", { payload: { id }, success: TaxNumber.Value, error }),
  Rpc.make("tax-number.set", {
    payload: { id, input: TaxNumber.SetInput, version },
    success: TaxNumber.TaxNumber,
    error,
  }),
  Rpc.make("tax-number.remove", {
    payload: { id, version },
    success: TaxNumber.TaxNumber,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("employee-tax-numbers.")
  .middleware(Api.RpcContext);

/** The handlers of {@link TaxNumberRpcs}, over `TaxNumbers`. */
export const layerTaxNumbers = TaxNumberRpcs.toLayer({
  "employee-tax-numbers.tax-number.get": (payload) =>
    Internal.withTaxNumbers((numbers) => numbers.get(payload.id)),
  "employee-tax-numbers.tax-number.reveal": (payload) =>
    Internal.withTaxNumbers((numbers) => numbers.reveal(payload.id)),
  "employee-tax-numbers.tax-number.set": (payload) =>
    Internal.withTaxNumbers((numbers) => numbers.set(payload.id, payload.input, payload.version)),
  "employee-tax-numbers.tax-number.remove": (payload) =>
    Internal.withTaxNumbers((numbers) => numbers.remove(payload.id, payload.version)),
});
