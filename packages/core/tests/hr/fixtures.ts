import * as Auth from "@thomasfosterau/effect-auth";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as Departments from "@thomasfosterau/effect-biz/hr/Departments";
import * as Employees from "@thomasfosterau/effect-biz/hr/Employees";
import * as EmploymentContracts from "@thomasfosterau/effect-biz/hr/EmploymentContracts";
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
    ],
    model: Authorization.model({
      principals: ["User"],
      catalogues: [
        Departments.actions,
        Employees.actions,
        EmploymentContracts.actions,
        Positions.actions,
      ],
    }),
  }),
);

/** The services over a stand-in provider. */
export const services = Layer.mergeAll(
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
).pipe(Layer.provideMerge(Layer.merge(StandIn.layer, authorizer)));
