import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Departments from "@thomasfosterau/effect-biz/hr/Departments";
import * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as Employees from "@thomasfosterau/effect-biz/hr/Employees";
import * as Positions from "@thomasfosterau/effect-biz/hr/Positions";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PartySql from "@thomasfosterau/effect-biz/party/Sql";
import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import * as SqlCompanies from "@thomasfosterau/effect-biz/sql/SqlCompanies";
import * as SqlNumberSequences from "@thomasfosterau/effect-biz/sql/SqlNumberSequences";
import * as SqlOutbox from "@thomasfosterau/effect-biz/sql/SqlOutbox";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as ChartPort from "@thomasfosterau/effect-biz/workflow/OrgChart";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { inCompanyWith } from "../../../core/tests/sales/fixtures.ts";
import * as Hr from "../../src/hr/Hr.ts";
import * as OrgChart from "../../src/hr/OrgChart.ts";
import type { Database } from "../databases.ts";

/** HR and the chart it gives approvals, over the parties and companies of a database. */
export const servicesOn = <E>(database: Layer.Layer<Database, E>) =>
  Layer.merge(Hr.layer, OrgChart.layer).pipe(
    Layer.provideMerge(Parties.layer),
    Layer.provideMerge(EventRecorder.layer),
    Layer.provideMerge(Layer.mergeAll(PartySql.layer, SqlNumberSequences.layer, SqlOutbox.layer())),
    Layer.provideMerge(SqlCompanies.layer),
    Layer.provideMerge(
      Layer.effectDiscard(
        Effect.orDie(Migrator.run([Foundation.module, PartySql.module, Hr.module])),
      ),
    ),
    Layer.provideMerge(
      Layer.mergeAll(
        database,
        Id.layerSequential,
        Authorization.layerPermissive,
        Localisation.layerDefault,
        Extension.layer([]),
      ),
    ),
  );

/** What a case runs with: the services, who asks, and for which company. */
export type Needs =
  | Layer.Success<ReturnType<typeof servicesOn>>
  | Parties.CallContext
  | Tenancy.CompanyContext;

/** Runs an effect for a new company, which numbers its employees. */
export const inCompany = inCompanyWith([["E", Employee.documentType]]);

export const day = (on: string) => CalendarDate.CalendarDate.make(on);

/** Creates a person who signs in by their name. */
export const newPerson = Effect.fnUntraced(function* (givenName: string) {
  const parties = yield* Parties.Parties;
  const { id } = yield* parties.create({
    details: new Party.Person({
      givenName,
      familyName: Option.none(),
      preferredName: Option.none(),
    }),
  });
  yield* parties.linkAccount(id, { type: "User", id: givenName });

  return id;
});

/** Hires a new person, who started long ago unless it says otherwise. */
export const hire = Effect.fnUntraced(function* (
  givenName: string,
  input: Partial<Employee.HireInput> = {},
) {
  const partyId = input.partyId ?? (yield* newPerson(givenName));
  return yield* Employees.Employees.use((employees) =>
    employees.hire({ startsOn: day("1960-01-01"), ...input, partyId }),
  );
});

/** Creates a department that its code names. */
export const newDepartment = (
  code: string,
  input: Omit<Parameters<Departments.Service["create"]>[0], "code" | "name"> = {},
) =>
  Departments.Departments.use((departments) => departments.create({ code, name: code, ...input }));

/** Creates a position. */
export const newPosition = (
  title: string,
  input: Omit<Parameters<Positions.Service["create"]>[0], "title"> = {},
) => Positions.Positions.use((positions) => positions.create({ title, ...input }));

const nameOf = Option.match({
  onNone: () => "nobody",
  onSome: ({ id }: { readonly id: string }) => id,
});

/** Who approvals are told somebody's manager is. */
export const managerOf = (name: string) =>
  ChartPort.OrgChart.use((chart) =>
    Effect.map(chart.managerOf({ type: "User", id: name }), nameOf),
  );

/** Who approvals are told heads a department. */
export const headOf = (code: string) =>
  ChartPort.OrgChart.use((chart) => Effect.map(chart.headOf(code), nameOf));

/** The ids of some records. */
export const idsOf = Array.map(({ id }: { readonly id: string }) => id);
