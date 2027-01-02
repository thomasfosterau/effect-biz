import * as Auth from "@thomasfosterau/effect-auth";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as Checklists from "@thomasfosterau/effect-biz/hr/Checklists";
import * as ChecklistTemplates from "@thomasfosterau/effect-biz/hr/ChecklistTemplates";
import * as Departments from "@thomasfosterau/effect-biz/hr/Departments";
import * as Employees from "@thomasfosterau/effect-biz/hr/Employees";
import * as EmploymentContracts from "@thomasfosterau/effect-biz/hr/EmploymentContracts";
import * as LeaveLedger from "@thomasfosterau/effect-biz/hr/LeaveLedger";
import * as LeaveRequests from "@thomasfosterau/effect-biz/hr/LeaveRequests";
import * as LeaveTypes from "@thomasfosterau/effect-biz/hr/LeaveTypes";
import * as PersonalRecords from "@thomasfosterau/effect-biz/hr/PersonalRecords";
import * as TaxNumbers from "@thomasfosterau/effect-biz/hr/TaxNumbers";
import * as Positions from "@thomasfosterau/effect-biz/hr/Positions";
import { implementationOf, StandIn } from "../provider.fixtures.ts";

/** Ana does everything; Lee does nothing. */
const authorizer = Layer.orDie(
  Auth.Authorizer.Authorizer.layer({
    policies: [
      Auth.Policy.permit({
        id: "ana-manages",
        principal: Auth.Policy.eq(Auth.Entity.ref("User", "ana")),
      }),
      Auth.Policy.permit({
        id: "kim-sees-their-own-leave",
        principal: Auth.Policy.eq(Auth.Entity.ref("User", "kim")),
        resource: Auth.Policy.eq(
          Auth.Entity.ref(LeaveLedger.ENTITY, "0190a6e4-1c2d-7abc-8def-0123456789ab"),
        ),
      }),
    ],
    model: Authorization.model({
      principals: ["User"],
      catalogues: [
        Checklists.actions,
        ChecklistTemplates.actions,
        Departments.actions,
        Employees.actions,
        EmploymentContracts.actions,
        LeaveLedger.actions,
        LeaveRequests.actions,
        LeaveTypes.actions,
        PersonalRecords.actions,
        Positions.actions,
        TaxNumbers.actions,
      ],
    }),
  }),
);

/** The services over a stand-in provider. */
export const services = Layer.mergeAll(
  Layer.effect(
    Checklists.Checklists,
    Effect.flatMap(implementationOf<Checklists.Implementation>("Checklists"), Checklists.make),
  ),
  Layer.effect(
    ChecklistTemplates.ChecklistTemplates,
    Effect.flatMap(
      implementationOf<ChecklistTemplates.Implementation>("ChecklistTemplates"),
      ChecklistTemplates.make,
    ),
  ),
  Layer.effect(
    Departments.Departments,
    Effect.flatMap(implementationOf<Departments.Implementation>("Departments"), Departments.make),
  ),
  Layer.effect(
    Employees.Employees,
    Effect.flatMap(implementationOf<Employees.Implementation>("Employees"), Employees.make),
  ),
  Layer.effect(
    EmploymentContracts.EmploymentContracts,
    Effect.flatMap(
      implementationOf<EmploymentContracts.Implementation>("EmploymentContracts"),
      EmploymentContracts.make,
    ),
  ),
  Layer.effect(
    Positions.Positions,
    Effect.flatMap(implementationOf<Positions.Implementation>("Positions"), Positions.make),
  ),
  Layer.effect(
    LeaveLedger.LeaveLedger,
    Effect.flatMap(implementationOf<LeaveLedger.Implementation>("LeaveLedger"), LeaveLedger.make),
  ),
  Layer.effect(
    LeaveRequests.LeaveRequests,
    Effect.flatMap(
      implementationOf<LeaveRequests.Implementation>("LeaveRequests"),
      LeaveRequests.make,
    ),
  ),
  Layer.effect(
    LeaveTypes.LeaveTypes,
    Effect.flatMap(implementationOf<LeaveTypes.Implementation>("LeaveTypes"), LeaveTypes.make),
  ),
  Layer.effect(
    PersonalRecords.PersonalRecords,
    Effect.flatMap(
      implementationOf<PersonalRecords.Implementation>("PersonalRecords"),
      PersonalRecords.make,
    ),
  ),
  Layer.effect(
    TaxNumbers.TaxNumbers,
    Effect.flatMap(implementationOf<TaxNumbers.Implementation>("TaxNumbers"), TaxNumbers.make),
  ),
).pipe(Layer.provideMerge(Layer.merge(StandIn.layer, authorizer)));
