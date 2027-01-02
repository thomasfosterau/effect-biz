import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Auth from "@thomasfosterau/effect-auth";
import type * as Checklists from "@thomasfosterau/effect-biz/hr/Checklists";
import type * as ChecklistTemplates from "@thomasfosterau/effect-biz/hr/ChecklistTemplates";
import type * as Departments from "@thomasfosterau/effect-biz/hr/Departments";
import type * as Employees from "@thomasfosterau/effect-biz/hr/Employees";
import type * as EmploymentContracts from "@thomasfosterau/effect-biz/hr/EmploymentContracts";
import * as HrHttpApi from "@thomasfosterau/effect-biz/hr/HttpApi";
import * as LeaveHttpApi from "@thomasfosterau/effect-biz/hr/LeaveHttpApi";
import type * as LeaveLedger from "@thomasfosterau/effect-biz/hr/LeaveLedger";
import * as LeaveRequestHttpApi from "@thomasfosterau/effect-biz/hr/LeaveRequestHttpApi";
import * as LeaveRequestRpc from "@thomasfosterau/effect-biz/hr/LeaveRequestRpc";
import type * as LeaveRequests from "@thomasfosterau/effect-biz/hr/LeaveRequests";
import * as LeaveRpc from "@thomasfosterau/effect-biz/hr/LeaveRpc";
import type * as LeaveTypes from "@thomasfosterau/effect-biz/hr/LeaveTypes";
import type * as PersonalRecords from "@thomasfosterau/effect-biz/hr/PersonalRecords";
import type * as TaxNumbers from "@thomasfosterau/effect-biz/hr/TaxNumbers";
import type * as Positions from "@thomasfosterau/effect-biz/hr/Positions";
import * as HrRpc from "@thomasfosterau/effect-biz/hr/Rpc";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as RpcTest from "effect/rpc/RpcTest";
import { tenant } from "../catalogue/fixtures.ts";
import { sendRpcTo, signInTo, surfaces } from "../host.fixtures.ts";

/** A host that serves HR. */
export const HostApi = HttpApi.make("host")
  .add(HrHttpApi.HrGroup)
  .add(HrHttpApi.TaxNumberGroup)
  .add(LeaveHttpApi.LeaveGroup)
  .add(LeaveRequestHttpApi.LeaveRequestGroup);

/** Makes the requests that follow come from a principal of the current company. */
export const signIn = signInTo(tenant);

/** A user of the host's. */
export const user = (id: string) => Auth.Entity.ref("User", id);

type Services =
  | Checklists.Checklists
  | ChecklistTemplates.ChecklistTemplates
  | Departments.Departments
  | Employees.Employees
  | EmploymentContracts.EmploymentContracts
  | LeaveLedger.LeaveLedger
  | LeaveRequests.LeaveRequests
  | LeaveTypes.LeaveTypes
  | PersonalRecords.PersonalRecords
  | Positions.Positions
  | TaxNumbers.TaxNumbers;

/** HR's services over both surfaces. */
export const hostOver = <A, E>(services: Layer.Layer<Services | A, E>) =>
  Layer.mergeAll(
    HttpApiBuilder.group(HostApi, "hr", (handlers) => handlers.handleAll(HrHttpApi.handlers)).pipe(
      HttpRouter.provideRequest(services),
    ),
    HttpApiBuilder.group(HostApi, "employee-tax-numbers", (handlers) =>
      handlers.handleAll(HrHttpApi.taxNumberHandlers),
    ).pipe(HttpRouter.provideRequest(services)),
    HttpApiBuilder.group(HostApi, "leave", (handlers) =>
      handlers.handleAll(LeaveHttpApi.handlers),
    ).pipe(HttpRouter.provideRequest(services)),
    HttpApiBuilder.group(HostApi, "leave-requests", (handlers) =>
      handlers.handleAll(LeaveRequestHttpApi.handlers),
    ).pipe(HttpRouter.provideRequest(services)),
    HrRpc.layer,
    HrRpc.layerTaxNumbers,
    LeaveRpc.layer,
    LeaveRequestRpc.layer,
  ).pipe(Layer.provideMerge(surfaces), Layer.provideMerge(services));

/** Every RPC of HR. */
export const rpcs = HrRpc.HrRpcs.merge(
  HrRpc.TaxNumberRpcs,
  LeaveRpc.LeaveRpcs,
  LeaveRequestRpc.LeaveRequestRpcs,
);

/** A typed client of each surface. */
export const clients = Effect.all(
  {
    http: Testing.httpClient(HostApi, ["hr", "employee-tax-numbers", "leave", "leave-requests"]),
    rpc: RpcTest.makeClient(rpcs),
  },
  { concurrency: 1 },
);

/** Sends an RPC as a client that no type holds, and reads the answer. */
export const sendRpc = sendRpcTo(rpcs);
