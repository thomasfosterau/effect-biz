/**
 * Employees, departments and positions over JSON:API.
 *
 * It needs the optional peer `@thomasfosterau/effect-jsonapi`; nothing else
 * in the module does.
 *
 * See {@link handlers} for an example.
 *
 * @module
 */

import * as Endpoint from "@thomasfosterau/effect-jsonapi/Endpoint";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Group from "@thomasfosterau/effect-jsonapi/Group";
import * as Handlers from "@thomasfosterau/effect-jsonapi/Handlers";
import * as MediaType from "@thomasfosterau/effect-jsonapi/MediaType";
import * as JsonApiQuery from "@thomasfosterau/effect-jsonapi/Query";
import * as Resource from "@thomasfosterau/effect-jsonapi/Resource";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Api from "../Api.js";
import * as Audit from "../Audit.js";
import * as CalendarDate from "../CalendarDate.js";
import * as JsonApi from "../JsonApi.js";
import * as Checklist from "./Checklist.js";
import type * as Checklists from "./Checklists.js";
import * as ChecklistTemplate from "./ChecklistTemplate.js";
import type * as ChecklistTemplates from "./ChecklistTemplates.js";
import * as Department from "./Department.js";
import type * as Departments from "./Departments.js";
import * as Employee from "./Employee.js";
import type * as Employees from "./Employees.js";
import * as EmploymentContract from "./EmploymentContract.js";
import type * as EmploymentContracts from "./EmploymentContracts.js";
import * as FinalPay from "./FinalPay.js";
import * as Internal from "./internal/api.js";
import * as PersonalRecord from "./PersonalRecord.js";
import type * as PersonalRecords from "./PersonalRecords.js";
import * as Position from "./Position.js";
import type * as Positions from "./Positions.js";
import * as TaxNumber from "./TaxNumber.js";
import type * as TaxNumbers from "./TaxNumbers.js";

const equality = Filter.able(["eq", "in"]);
const range = Filter.able(["gt", "gte", "lt", "lte"]);

const EmployeeResource = Resource.make("employees", {
  id: Employee.EmployeeId,
  attributes: {
    ...Struct.omit(Employee.Employee.fields, ["id", "audit"]),
    companyId: Employee.Employee.fields.companyId.pipe(equality),
    partyId: Employee.Employee.fields.partyId.pipe(equality),
    number: Employee.Employee.fields.number.pipe(equality),
    isOnLeave: Employee.Employee.fields.isOnLeave.pipe(equality),
    startsOn: Employee.Employee.fields.startsOn.pipe(range),
  },
  meta: JsonApi.Meta,
});

const employeeOf = (each: Employee.Employee) => ({
  type: "employees" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const EmployeeDocument = [
  MediaType.asJsonApi(
    EmployeeResource.document().annotate({ identifier: "EmployeeDocument" }),
    200,
  ),
] as const;

const employeesQuery = JsonApiQuery.schema(EmployeeResource, {
  filter: true,
  sort: ["number", "startsOn"],
  page: JsonApi.page,
  parameters: {
    archivedState: JsonApi.listParameters.archivedState,
    departmentId: Schema.optionalKey(Department.DepartmentId),
    positionId: Schema.optionalKey(Position.PositionId),
    managerId: Schema.optionalKey(Employee.EmployeeId),
    employedOn: Schema.optionalKey(CalendarDate.CalendarDate),
  },
});

const DepartmentResource = Resource.make("departments", {
  id: Department.DepartmentId,
  attributes: {
    ...Struct.omit(Department.Department.fields, ["id", "audit"]),
    companyId: Department.Department.fields.companyId.pipe(equality),
    code: Department.Department.fields.code.pipe(equality),
    name: Department.Department.fields.name.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const departmentOf = (each: Department.Department) => ({
  type: "departments" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const DepartmentDocument = [
  MediaType.asJsonApi(
    DepartmentResource.document().annotate({ identifier: "DepartmentDocument" }),
    200,
  ),
] as const;

const departmentsQuery = JsonApiQuery.schema(DepartmentResource, {
  filter: true,
  sort: ["code", "name"],
  page: JsonApi.page,
  parameters: {
    archivedState: JsonApi.listParameters.archivedState,
  },
});

const PositionResource = Resource.make("positions", {
  id: Position.PositionId,
  attributes: {
    ...Struct.omit(Position.Position.fields, ["id", "audit"]),
    companyId: Position.Position.fields.companyId.pipe(equality),
    title: Position.Position.fields.title.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const positionOf = (each: Position.Position) => ({
  type: "positions" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const PositionDocument = [
  MediaType.asJsonApi(
    PositionResource.document().annotate({ identifier: "PositionDocument" }),
    200,
  ),
] as const;

const positionsQuery = JsonApiQuery.schema(PositionResource, {
  filter: true,
  sort: ["title"],
  page: JsonApi.page,
  parameters: {
    archivedState: JsonApi.listParameters.archivedState,
  },
});

const PersonalRecordResource = Resource.make("personal-records", {
  id: Employee.EmployeeId,
  attributes: Struct.omit(PersonalRecord.PersonalRecord.fields, ["id", "audit"]),
  meta: JsonApi.Meta,
});

const personalRecordOf = (each: PersonalRecord.PersonalRecord) => ({
  type: "personal-records" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const PersonalRecordDocument = [
  MediaType.asJsonApi(
    PersonalRecordResource.document().annotate({ identifier: "PersonalRecordDocument" }),
    200,
  ),
] as const;

const TaxNumberResource = Resource.make("tax-numbers", {
  id: Employee.EmployeeId,
  attributes: Struct.omit(TaxNumber.TaxNumber.fields, ["id", "audit"]),
  meta: JsonApi.Meta,
});

const taxNumberOf = (each: TaxNumber.TaxNumber) => ({
  type: "tax-numbers" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const TaxNumberDocument = [
  MediaType.asJsonApi(
    TaxNumberResource.document().annotate({ identifier: "TaxNumberDocument" }),
    200,
  ),
] as const;

const EmploymentContractResource = Resource.make("employment-contracts", {
  id: EmploymentContract.EmploymentContractId,
  attributes: {
    ...Struct.omit(EmploymentContract.EmploymentContract.fields, ["id", "audit"]),
    companyId: EmploymentContract.EmploymentContract.fields.companyId.pipe(equality),
    employeeId: EmploymentContract.EmploymentContract.fields.employeeId.pipe(equality),
    startsOn: EmploymentContract.EmploymentContract.fields.startsOn.pipe(range),
  },
  meta: JsonApi.Meta,
});

const contractOf = (each: EmploymentContract.EmploymentContract) => ({
  type: "employment-contracts" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const EmploymentContractDocument = [
  MediaType.asJsonApi(
    EmploymentContractResource.document().annotate({ identifier: "EmploymentContractDocument" }),
    200,
  ),
] as const;

const contractsQuery = JsonApiQuery.schema(EmploymentContractResource, {
  filter: true,
  sort: ["startsOn"],
  page: JsonApi.page,
  parameters: {
    archivedState: JsonApi.listParameters.archivedState,
    inForceOn: Schema.optionalKey(CalendarDate.CalendarDate),
  },
});

const ChecklistTemplateResource = Resource.make("checklist-templates", {
  id: ChecklistTemplate.ChecklistTemplateId,
  attributes: {
    ...Struct.omit(ChecklistTemplate.ChecklistTemplate.fields, ["id", "audit"]),
    companyId: ChecklistTemplate.ChecklistTemplate.fields.companyId.pipe(equality),
    kind: ChecklistTemplate.ChecklistTemplate.fields.kind.pipe(equality),
    name: ChecklistTemplate.ChecklistTemplate.fields.name.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const templateOf = (each: ChecklistTemplate.ChecklistTemplate) => ({
  type: "checklist-templates" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const ChecklistTemplateDocument = [
  MediaType.asJsonApi(
    ChecklistTemplateResource.document().annotate({ identifier: "ChecklistTemplateDocument" }),
    200,
  ),
] as const;

const templatesQuery = JsonApiQuery.schema(ChecklistTemplateResource, {
  filter: true,
  sort: ["name"],
  page: JsonApi.page,
  parameters: {
    archivedState: JsonApi.listParameters.archivedState,
  },
});

const ChecklistResource = Resource.make("checklists", {
  id: Checklist.ChecklistId,
  attributes: {
    ...Struct.omit(Checklist.Checklist.fields, ["id", "audit"]),
    companyId: Checklist.Checklist.fields.companyId.pipe(equality),
    employeeId: Checklist.Checklist.fields.employeeId.pipe(equality),
    templateId: Checklist.Checklist.fields.templateId.pipe(equality),
    kind: Checklist.Checklist.fields.kind.pipe(equality),
    basisOn: Checklist.Checklist.fields.basisOn.pipe(range),
  },
  meta: JsonApi.Meta,
});

const checklistOf = (each: Checklist.Checklist) => ({
  type: "checklists" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const ChecklistDocument = [
  MediaType.asJsonApi(
    ChecklistResource.document().annotate({ identifier: "ChecklistDocument" }),
    200,
  ),
] as const;

const checklistsQuery = JsonApiQuery.schema(ChecklistResource, {
  filter: true,
  sort: ["basisOn"],
  page: JsonApi.page,
  parameters: {
    archivedState: JsonApi.listParameters.archivedState,
    isOpen: Schema.optionalKey(Schema.Literals(["true", "false"])),
    overdueOn: Schema.optionalKey(CalendarDate.CalendarDate),
  },
});

/** The version that was read, or none for what is not there yet. */
const firstVersion = Schema.optionalKey(Audit.Version);

const { version } = JsonApi.VersionPayload.fields.meta.fields;

/** What a command is refused with. */
const ruleErrors = [
  JsonApi.NotFound,
  JsonApi.ValidationError,
  JsonApi.ConcurrencyConflict,
  JsonApi.InvalidTransition,
  JsonApi.BusinessRuleViolation,
] as const;

/** What reading those above or below an employee is refused with. */
const chartErrors = [
  JsonApi.NotFound,
  JsonApi.ValidationError,
  JsonApi.BusinessRuleViolation,
] as const;

/** Every command and query of HR's services, but for `TaxNumbers`. */
export const HrGroup = Group.make("hr")
  .add(
    Endpoint.create(EmployeeResource, {
      identifier: "employee.hire",
      payload: JsonApi.createPayload("employees", Employee.HireInput),
      idempotency: true,
      error: [...ruleErrors, JsonApi.AlreadyExists],
    }),
    Endpoint.get(EmployeeResource, { identifier: "employee.get", error: JsonApi.NotFound }),
    Endpoint.list(EmployeeResource, {
      identifier: "employee.list",
      query: employeesQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.list(EmployeeResource, {
      identifier: "employee.managers",
      path: "/employees/:id/managers",
      params: { id: Employee.EmployeeId },
      error: chartErrors,
    }),
    Endpoint.list(EmployeeResource, {
      identifier: "employee.reports",
      path: "/employees/:id/reports",
      params: { id: Employee.EmployeeId },
      error: chartErrors,
    }),
    Endpoint.update(EmployeeResource, {
      identifier: "employee.update",
      payload: Schema.Struct({
        data: Schema.Struct({
          type: Schema.Literal("employees"),
          id: Employee.EmployeeId,
          attributes: Employee.UpdateInput,
          meta: JsonApi.VersionPayload.fields.meta,
        }),
      }),
      error: ruleErrors,
    }),
    Endpoint.action(EmployeeResource, "employee.assign", {
      path: "/employees/:id/assign",
      payload: JsonApi.actionPayload({ ...Employee.AssignInput.fields, version }),
      success: EmployeeDocument,
      error: ruleErrors,
    }),
    Endpoint.action(EmployeeResource, "employee.terminate", {
      path: "/employees/:id/terminate",
      payload: JsonApi.actionPayload({ ...Employee.TerminateInput.fields, version }),
      success: EmployeeDocument,
      error: ruleErrors,
    }),
    Endpoint.action(EmployeeResource, "employee.reinstate", {
      path: "/employees/:id/reinstate",
      payload: JsonApi.VersionPayload,
      success: EmployeeDocument,
      error: ruleErrors,
    }),
    Endpoint.action(EmployeeResource, "employee.archive", {
      path: "/employees/:id/archive",
      payload: JsonApi.VersionPayload,
      success: EmployeeDocument,
      error: ruleErrors,
    }),
    Endpoint.action(EmployeeResource, "employee.restore", {
      path: "/employees/:id/restore",
      payload: JsonApi.VersionPayload,
      success: EmployeeDocument,
      error: ruleErrors,
    }),
    Endpoint.list(PersonalRecordResource, {
      identifier: "personal-record.get",
      path: "/employees/:id/personal-record",
      params: { id: Employee.EmployeeId },
      error: JsonApi.NotFound,
    }),
    Endpoint.action(PersonalRecordResource, "personal-record.set", {
      method: "PATCH",
      path: "/employees/:id/personal-record",
      payload: JsonApi.actionPayload({
        ...PersonalRecord.SetInput.fields,
        version: firstVersion,
      }),
      success: PersonalRecordDocument,
      error: ruleErrors,
    }),
    Endpoint.action(EmployeeResource, "employee.final-pay", {
      path: "/employees/:id/final-pay",
      success: JsonApi.actionPayload(FinalPay.FinalPay.fields),
      error: ruleErrors,
    }),
    Endpoint.create(EmploymentContractResource, {
      identifier: "contract.start",
      payload: JsonApi.createPayload("employment-contracts", EmploymentContract.StartInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.get(EmploymentContractResource, {
      identifier: "contract.get",
      error: JsonApi.NotFound,
    }),
    Endpoint.list(EmploymentContractResource, {
      identifier: "contract.list",
      query: contractsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.collectionAction(EmploymentContractResource, "contract.segments", {
      path: "/employment-contracts/segments",
      payload: JsonApi.actionPayload(EmploymentContract.BetweenInput.fields),
      success: JsonApi.actionPayload({ segments: Schema.Array(EmploymentContract.Segment) }),
      error: ruleErrors,
    }),
    Endpoint.action(EmploymentContractResource, "contract.vary", {
      path: "/employment-contracts/:id/vary",
      payload: JsonApi.actionPayload({ ...EmploymentContract.VaryInput.fields, version }),
      success: EmploymentContractDocument,
      error: ruleErrors,
    }),
    Endpoint.action(EmploymentContractResource, "contract.end", {
      path: "/employment-contracts/:id/end",
      payload: JsonApi.actionPayload({ ...EmploymentContract.EndInput.fields, version }),
      success: EmploymentContractDocument,
      error: ruleErrors,
    }),
    Endpoint.action(EmploymentContractResource, "contract.reopen", {
      path: "/employment-contracts/:id/reopen",
      payload: JsonApi.VersionPayload,
      success: EmploymentContractDocument,
      error: ruleErrors,
    }),
    Endpoint.action(EmploymentContractResource, "contract.archive", {
      path: "/employment-contracts/:id/archive",
      payload: JsonApi.VersionPayload,
      success: EmploymentContractDocument,
      error: ruleErrors,
    }),
    Endpoint.action(EmploymentContractResource, "contract.restore", {
      path: "/employment-contracts/:id/restore",
      payload: JsonApi.VersionPayload,
      success: EmploymentContractDocument,
      error: ruleErrors,
    }),
    Endpoint.create(ChecklistTemplateResource, {
      identifier: "checklist-template.create",
      payload: JsonApi.createPayload("checklist-templates", ChecklistTemplate.CreateInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.get(ChecklistTemplateResource, {
      identifier: "checklist-template.get",
      error: JsonApi.NotFound,
    }),
    Endpoint.list(ChecklistTemplateResource, {
      identifier: "checklist-template.list",
      query: templatesQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(ChecklistTemplateResource, {
      identifier: "checklist-template.update",
      payload: Schema.Struct({
        data: Schema.Struct({
          type: Schema.Literal("checklist-templates"),
          id: ChecklistTemplate.ChecklistTemplateId,
          attributes: ChecklistTemplate.UpdateInput,
          meta: JsonApi.VersionPayload.fields.meta,
        }),
      }),
      error: ruleErrors,
    }),
    Endpoint.action(ChecklistTemplateResource, "checklist-template.archive", {
      path: "/checklist-templates/:id/archive",
      payload: JsonApi.VersionPayload,
      success: ChecklistTemplateDocument,
      error: ruleErrors,
    }),
    Endpoint.action(ChecklistTemplateResource, "checklist-template.restore", {
      path: "/checklist-templates/:id/restore",
      payload: JsonApi.VersionPayload,
      success: ChecklistTemplateDocument,
      error: ruleErrors,
    }),
    Endpoint.create(ChecklistResource, {
      identifier: "checklist.start",
      payload: JsonApi.createPayload("checklists", Checklist.StartInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.get(ChecklistResource, { identifier: "checklist.get", error: JsonApi.NotFound }),
    Endpoint.list(ChecklistResource, {
      identifier: "checklist.list",
      query: checklistsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.action(ChecklistResource, "checklist.complete-task", {
      path: "/checklists/:id/tasks/:taskId/complete",
      params: { id: Checklist.ChecklistId, taskId: Checklist.ChecklistTaskId },
      payload: JsonApi.actionPayload({ ...Checklist.CompleteInput.fields, version }),
      success: ChecklistDocument,
      error: ruleErrors,
    }),
    Endpoint.action(ChecklistResource, "checklist.waive-task", {
      path: "/checklists/:id/tasks/:taskId/waive",
      params: { id: Checklist.ChecklistId, taskId: Checklist.ChecklistTaskId },
      payload: JsonApi.VersionPayload,
      success: ChecklistDocument,
      error: ruleErrors,
    }),
    Endpoint.action(ChecklistResource, "checklist.reopen-task", {
      path: "/checklists/:id/tasks/:taskId/reopen",
      params: { id: Checklist.ChecklistId, taskId: Checklist.ChecklistTaskId },
      payload: JsonApi.VersionPayload,
      success: ChecklistDocument,
      error: ruleErrors,
    }),
    Endpoint.action(ChecklistResource, "checklist.cancel", {
      path: "/checklists/:id/cancel",
      payload: JsonApi.VersionPayload,
      success: ChecklistDocument,
      error: ruleErrors,
    }),
    Endpoint.create(DepartmentResource, {
      identifier: "department.create",
      payload: JsonApi.createPayload("departments", Department.CreateInput),
      idempotency: true,
      error: [...ruleErrors, JsonApi.AlreadyExists],
    }),
    Endpoint.get(DepartmentResource, { identifier: "department.get", error: JsonApi.NotFound }),
    Endpoint.list(DepartmentResource, {
      identifier: "department.list",
      query: departmentsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(DepartmentResource, {
      identifier: "department.update",
      payload: Schema.Struct({
        data: Schema.Struct({
          type: Schema.Literal("departments"),
          id: Department.DepartmentId,
          attributes: Department.UpdateInput,
          meta: JsonApi.VersionPayload.fields.meta,
        }),
      }),
      error: ruleErrors,
    }),
    Endpoint.action(DepartmentResource, "department.archive", {
      path: "/departments/:id/archive",
      payload: JsonApi.VersionPayload,
      success: DepartmentDocument,
      error: ruleErrors,
    }),
    Endpoint.action(DepartmentResource, "department.restore", {
      path: "/departments/:id/restore",
      payload: JsonApi.VersionPayload,
      success: DepartmentDocument,
      error: ruleErrors,
    }),
    Endpoint.create(PositionResource, {
      identifier: "position.create",
      payload: JsonApi.createPayload("positions", Position.CreateInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.get(PositionResource, { identifier: "position.get", error: JsonApi.NotFound }),
    Endpoint.list(PositionResource, {
      identifier: "position.list",
      query: positionsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(PositionResource, {
      identifier: "position.update",
      payload: Schema.Struct({
        data: Schema.Struct({
          type: Schema.Literal("positions"),
          id: Position.PositionId,
          attributes: Position.UpdateInput,
          meta: JsonApi.VersionPayload.fields.meta,
        }),
      }),
      error: ruleErrors,
    }),
    Endpoint.action(PositionResource, "position.archive", {
      path: "/positions/:id/archive",
      payload: JsonApi.VersionPayload,
      success: PositionDocument,
      error: ruleErrors,
    }),
    Endpoint.action(PositionResource, "position.restore", {
      path: "/positions/:id/restore",
      payload: JsonApi.VersionPayload,
      success: PositionDocument,
      error: ruleErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

/**
 * Every command and query of `TaxNumbers`, in a group of its own: add it only
 * where the host keeps tax numbers, and wants them to be read and written
 * over HTTP. Nothing but `tax-number.reveal` answers with one.
 */
export const TaxNumberGroup = Group.make("employee-tax-numbers")
  .add(
    Endpoint.list(TaxNumberResource, {
      identifier: "tax-number.get",
      path: "/employees/:id/tax-number",
      params: { id: Employee.EmployeeId },
      error: JsonApi.NotFound,
    }),
    Endpoint.action(TaxNumberResource, "tax-number.reveal", {
      path: "/employees/:id/tax-number/reveal",
      success: JsonApi.actionPayload({ value: TaxNumber.Value }),
      error: JsonApi.NotFound,
    }),
    Endpoint.action(TaxNumberResource, "tax-number.set", {
      method: "PATCH",
      path: "/employees/:id/tax-number",
      payload: JsonApi.actionPayload({ ...TaxNumber.SetInput.fields, version: firstVersion }),
      success: TaxNumberDocument,
      error: ruleErrors,
    }),
    Endpoint.action(TaxNumberResource, "tax-number.remove", {
      path: "/employees/:id/tax-number/remove",
      payload: JsonApi.VersionPayload,
      success: TaxNumberDocument,
      error: ruleErrors,
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

const employeeDocument = Effect.map((each: Employee.Employee) => Handlers.data(employeeOf(each)));

const departmentDocument = Effect.map((each: Department.Department) =>
  Handlers.data(departmentOf(each)),
);

const positionDocument = Effect.map((each: Position.Position) => Handlers.data(positionOf(each)));

const contractDocument = Effect.map((each: EmploymentContract.EmploymentContract) =>
  Handlers.data(contractOf(each)),
);

const templateDocument = Effect.map((each: ChecklistTemplate.ChecklistTemplate) =>
  Handlers.data(templateOf(each)),
);

const checklistDocument = Effect.map((each: Checklist.Checklist) =>
  Handlers.data(checklistOf(each)),
);

const personalRecordDocument = Effect.map((each: PersonalRecord.PersonalRecord) =>
  Handlers.data(personalRecordOf(each)),
);

const taxNumberDocument = Effect.map((each: TaxNumber.TaxNumber) =>
  Handlers.data(taxNumberOf(each)),
);

/** Everybody above or below an employee, in one answer. */
const employeesDocument = Effect.map((all: ReadonlyArray<Employee.Employee>) =>
  Handlers.collection(Array.map(all, employeeOf)),
);

/**
 * The handlers of {@link HrGroup}, over the module's services. The host
 * implements the group in its own API with them.
 *
 * @example
 * ```ts
 * import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
 * import * as HrHttpApi from "@thomasfosterau/effect-biz/hr/HttpApi";
 *
 * // The host's API: its other groups, then this one.
 * const HostApi = HttpApi.make("host").add(HrHttpApi.HrGroup);
 *
 * // Give it the services with `HttpRouter.provideRequest`, and `JsonApi.layer`
 * // and an `Api.RequestContext` of your own that names the caller's principal.
 * export const HrLive = HttpApiBuilder.group(HostApi, "hr", (handlers) =>
 *   handlers.handleAll(HrHttpApi.handlers),
 * );
 *
 * const { paths } = OpenApi.fromApi(HostApi);
 * console.log(paths["/employees/{id}/assign"]?.post?.operationId); // "hr.employee.assign"
 * ```
 */
export const handlers: JsonApi.HandlersOf<
  typeof HrGroup,
  | Checklists.Checklists
  | ChecklistTemplates.ChecklistTemplates
  | Departments.Departments
  | Employees.Employees
  | EmploymentContracts.EmploymentContracts
  | PersonalRecords.PersonalRecords
  | Positions.Positions
  | Api.CallerServices
> = {
  "employee.hire": ({ payload }) =>
    Internal.withEmployees((employees) => employees.hire(payload.data.attributes)).pipe(
      employeeDocument,
    ),
  "employee.list": ({ query }) =>
    Effect.gen(function* () {
      const { departmentId, positionId, managerId, employedOn } = query;
      const request = yield* JsonApi.toListRequest(Internal.ListEmployees, query);
      const page = yield* Internal.findEmployees({
        ...request,
        holding: {
          ...(departmentId !== undefined && { departmentIds: [departmentId] }),
          ...(positionId !== undefined && { positionIds: [positionId] }),
          ...(managerId !== undefined && { managerIds: [managerId] }),
          ...(employedOn !== undefined && { employedOn }),
        },
      });

      return JsonApi.collectionOf(
        page,
        employeeOf,
        "/employees",
        JsonApiQuery.canonicalPairs(employeesQuery)(query),
      );
    }),
  "employee.managers": ({ params }) =>
    Internal.withEmployees((employees) => employees.managersOf(params.id)).pipe(employeesDocument),
  "employee.reports": ({ params }) =>
    Internal.withEmployees((employees) => employees.reportsOf(params.id)).pipe(employeesDocument),
  "employee.assign": ({ params, payload: { meta } }) =>
    Internal.withEmployees((employees) =>
      employees.assign(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(employeeDocument),
  "employee.terminate": ({ params, payload: { meta } }) =>
    Internal.withEmployees((employees) =>
      employees.terminate(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(employeeDocument),
  "employee.reinstate": ({ params, payload: { meta } }) =>
    Internal.withEmployees((employees) => employees.reinstate(params.id, meta.version)).pipe(
      employeeDocument,
    ),
  "employee.get": ({ params }) =>
    Internal.withEmployees((employees) => employees.get(params.id)).pipe(employeeDocument),
  "employee.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withEmployees((employees) =>
        employees.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(employeeDocument),
  "employee.archive": ({ params, payload: { meta } }) =>
    Internal.withEmployees((employees) => employees.archive(params.id, meta.version)).pipe(
      employeeDocument,
    ),
  "employee.restore": ({ params, payload: { meta } }) =>
    Internal.withEmployees((employees) => employees.restore(params.id, meta.version)).pipe(
      employeeDocument,
    ),
  // As a list, as an employee may have none.
  "personal-record.get": ({ params }) =>
    Effect.map(
      Internal.withPersonalRecords((records) => records.get(params.id)),
      (record) => Handlers.collection(Array.map(Option.toArray(record), personalRecordOf)),
    ),
  "personal-record.set": ({ params, payload: { meta } }) =>
    Internal.withPersonalRecords((records) =>
      records.set(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(personalRecordDocument),
  "employee.final-pay": ({ params }) =>
    Effect.map(
      Internal.withEmployees((employees) => employees.finalPay(params.id)),
      (meta) => ({ meta }),
    ),
  "contract.start": ({ payload }) =>
    Internal.withContracts((contracts) => contracts.start(payload.data.attributes)).pipe(
      contractDocument,
    ),
  "contract.get": ({ params }) =>
    Internal.withContracts((contracts) => contracts.get(params.id)).pipe(contractDocument),
  "contract.list": ({ query }) =>
    Effect.gen(function* () {
      const { inForceOn } = query;
      const request = yield* JsonApi.toListRequest(Internal.ListContracts, query);
      const page = yield* Internal.findContracts({
        ...request,
        holding: {
          ...(inForceOn !== undefined && { inForceOn }),
        },
      });

      return JsonApi.collectionOf(
        page,
        contractOf,
        "/employment-contracts",
        JsonApiQuery.canonicalPairs(contractsQuery)(query),
      );
    }),
  "contract.segments": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withContracts((contracts) => contracts.between(meta)),
      (segments) => ({ meta: { segments } }),
    ),
  "contract.vary": ({ params, payload: { meta } }) =>
    Internal.withContracts((contracts) =>
      contracts.vary(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(contractDocument),
  "contract.end": ({ params, payload: { meta } }) =>
    Internal.withContracts((contracts) =>
      contracts.end(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(contractDocument),
  "contract.reopen": ({ params, payload: { meta } }) =>
    Internal.withContracts((contracts) => contracts.reopen(params.id, meta.version)).pipe(
      contractDocument,
    ),
  "contract.archive": ({ params, payload: { meta } }) =>
    Internal.withContracts((contracts) => contracts.archive(params.id, meta.version)).pipe(
      contractDocument,
    ),
  "contract.restore": ({ params, payload: { meta } }) =>
    Internal.withContracts((contracts) => contracts.restore(params.id, meta.version)).pipe(
      contractDocument,
    ),
  "checklist-template.create": ({ payload }) =>
    Internal.withTemplates((templates) => templates.create(payload.data.attributes)).pipe(
      templateDocument,
    ),
  "checklist-template.get": ({ params }) =>
    Internal.withTemplates((templates) => templates.get(params.id)).pipe(templateDocument),
  "checklist-template.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListTemplates, query);
      const page = yield* Internal.findTemplates(request);

      return JsonApi.collectionOf(
        page,
        templateOf,
        "/checklist-templates",
        JsonApiQuery.canonicalPairs(templatesQuery)(query),
      );
    }),
  "checklist-template.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withTemplates((templates) =>
        templates.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(templateDocument),
  "checklist-template.archive": ({ params, payload: { meta } }) =>
    Internal.withTemplates((templates) => templates.archive(params.id, meta.version)).pipe(
      templateDocument,
    ),
  "checklist-template.restore": ({ params, payload: { meta } }) =>
    Internal.withTemplates((templates) => templates.restore(params.id, meta.version)).pipe(
      templateDocument,
    ),
  "checklist.start": ({ payload }) =>
    Internal.withChecklists((checklists) => checklists.start(payload.data.attributes)).pipe(
      checklistDocument,
    ),
  "checklist.get": ({ params }) =>
    Internal.withChecklists((checklists) => checklists.get(params.id)).pipe(checklistDocument),
  "checklist.list": ({ query }) =>
    Effect.gen(function* () {
      const { isOpen, overdueOn } = query;
      const request = yield* JsonApi.toListRequest(Internal.ListChecklists, query);
      const page = yield* Internal.findChecklists({
        ...request,
        holding: {
          ...(isOpen !== undefined && { isOpen: isOpen === "true" }),
          ...(overdueOn !== undefined && { overdueOn }),
        },
      });

      return JsonApi.collectionOf(
        page,
        checklistOf,
        "/checklists",
        JsonApiQuery.canonicalPairs(checklistsQuery)(query),
      );
    }),
  "checklist.complete-task": ({ params, payload: { meta } }) =>
    Internal.withChecklists((checklists) =>
      checklists.complete(params.id, params.taskId, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(checklistDocument),
  "checklist.waive-task": ({ params, payload: { meta } }) =>
    Internal.withChecklists((checklists) =>
      checklists.waive(params.id, params.taskId, meta.version),
    ).pipe(checklistDocument),
  "checklist.reopen-task": ({ params, payload: { meta } }) =>
    Internal.withChecklists((checklists) =>
      checklists.reopen(params.id, params.taskId, meta.version),
    ).pipe(checklistDocument),
  "checklist.cancel": ({ params, payload: { meta } }) =>
    Internal.withChecklists((checklists) => checklists.cancel(params.id, meta.version)).pipe(
      checklistDocument,
    ),
  "department.create": ({ payload }) =>
    Internal.withDepartments((departments) => departments.create(payload.data.attributes)).pipe(
      departmentDocument,
    ),
  "department.get": ({ params }) =>
    Internal.withDepartments((departments) => departments.get(params.id)).pipe(departmentDocument),
  "department.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListDepartments, query);
      const page = yield* Internal.findDepartments(request);

      return JsonApi.collectionOf(
        page,
        departmentOf,
        "/departments",
        JsonApiQuery.canonicalPairs(departmentsQuery)(query),
      );
    }),
  "department.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withDepartments((departments) =>
        departments.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(departmentDocument),
  "department.archive": ({ params, payload: { meta } }) =>
    Internal.withDepartments((departments) => departments.archive(params.id, meta.version)).pipe(
      departmentDocument,
    ),
  "department.restore": ({ params, payload: { meta } }) =>
    Internal.withDepartments((departments) => departments.restore(params.id, meta.version)).pipe(
      departmentDocument,
    ),
  "position.create": ({ payload }) =>
    Internal.withPositions((positions) => positions.create(payload.data.attributes)).pipe(
      positionDocument,
    ),
  "position.get": ({ params }) =>
    Internal.withPositions((positions) => positions.get(params.id)).pipe(positionDocument),
  "position.list": ({ query }) =>
    Effect.gen(function* () {
      const request = yield* JsonApi.toListRequest(Internal.ListPositions, query);
      const page = yield* Internal.findPositions(request);

      return JsonApi.collectionOf(
        page,
        positionOf,
        "/positions",
        JsonApiQuery.canonicalPairs(positionsQuery)(query),
      );
    }),
  "position.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withPositions((positions) =>
        positions.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(positionDocument),
  "position.archive": ({ params, payload: { meta } }) =>
    Internal.withPositions((positions) => positions.archive(params.id, meta.version)).pipe(
      positionDocument,
    ),
  "position.restore": ({ params, payload: { meta } }) =>
    Internal.withPositions((positions) => positions.restore(params.id, meta.version)).pipe(
      positionDocument,
    ),
};

/** The handlers of {@link TaxNumberGroup}, over `TaxNumbers`. */
export const taxNumberHandlers: JsonApi.HandlersOf<
  typeof TaxNumberGroup,
  TaxNumbers.TaxNumbers | Api.CallerServices
> = {
  "tax-number.get": ({ params }) =>
    Effect.map(
      Internal.withTaxNumbers((numbers) => numbers.get(params.id)),
      (number) => Handlers.collection(Array.map(Option.toArray(number), taxNumberOf)),
    ),
  "tax-number.reveal": ({ params }) =>
    Effect.map(
      Internal.withTaxNumbers((numbers) => numbers.reveal(params.id)),
      (value) => ({ meta: { value } }),
    ),
  "tax-number.set": ({ params, payload: { meta } }) =>
    Internal.withTaxNumbers((numbers) =>
      numbers.set(params.id, Struct.omit(meta, ["version"]), meta.version),
    ).pipe(taxNumberDocument),
  "tax-number.remove": ({ params, payload: { meta } }) =>
    Internal.withTaxNumbers((numbers) => numbers.remove(params.id, meta.version)).pipe(
      taxNumberDocument,
    ),
};
