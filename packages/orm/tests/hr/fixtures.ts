import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Departments from "@thomasfosterau/effect-biz/hr/Departments";
import * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as Employees from "@thomasfosterau/effect-biz/hr/Employees";
import * as EmploymentContract from "@thomasfosterau/effect-biz/hr/EmploymentContract";
import * as EmploymentContracts from "@thomasfosterau/effect-biz/hr/EmploymentContracts";
import * as LeaveEntry from "@thomasfosterau/effect-biz/hr/LeaveEntry";
import * as LeaveRules from "@thomasfosterau/effect-biz/hr/LeaveRules";
import * as Positions from "@thomasfosterau/effect-biz/hr/Positions";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as SecretStore from "@thomasfosterau/effect-biz/SecretStore";
import * as Foundation from "../../src/sql/Foundation.ts";
import * as Migrator from "../../src/sql/Migrator.ts";
import * as SqlCompanies from "../../src/sql/SqlCompanies.ts";
import * as SqlNumberSequences from "../../src/sql/SqlNumberSequences.ts";
import * as SqlOutbox from "../../src/sql/SqlOutbox.ts";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as ChartPort from "@thomasfosterau/effect-biz/workflow/OrgChart";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import { inCompanyWith } from "../sales/fixtures.ts";
import * as Hr from "../../src/hr/Hr.ts";
import * as PartyDirectory from "../../src/party/PartyDirectory.ts";
import * as OrgChart from "../../src/hr/OrgChart.ts";
import type { Database } from "../databases.ts";

/** What the host's store of secrets holds, and whether it refuses to delete. */
export class Vault extends Context.Service<
  Vault,
  {
    readonly held: Ref.Ref<HashMap.HashMap<SecretStore.SecretRef, Redacted.Redacted>>;
    readonly isStuck: Ref.Ref<boolean>;
  }
>()("test/Vault") {}

const layerVault = Layer.effect(
  SecretStore.SecretStore,
  Effect.map(Vault, ({ held, isStuck }) =>
    SecretStore.SecretStore.of({
      put: (ref, secret) => Ref.update(held, HashMap.set(ref, secret)),
      get: (ref) => Effect.map(Ref.get(held), HashMap.get(ref)),
      delete: (ref) =>
        Effect.flatMap(Ref.get(isStuck), (stuck) =>
          stuck
            ? Effect.fail(new BizError.Unavailable({ service: "SecretStore" }))
            : Ref.update(held, HashMap.remove(ref)),
        ),
    }),
  ),
).pipe(
  Layer.provideMerge(
    Layer.effect(
      Vault,
      Effect.all(
        {
          held: Ref.make(HashMap.empty<SecretStore.SecretRef, Redacted.Redacted>()),
          isStuck: Ref.make(false),
        },
        { concurrency: 1 },
      ),
    ),
  ),
);

/** Five days on the first of each year, when what is left of the last year's is lost. */
const yearly: LeaveRules.Rule = ({ days, opening, entries }) =>
  Effect.sync(() => {
    const on = day(`${CalendarDate.year(days.to)}-01-01`);
    if (on < days.from) return [];
    const left = BigDecimal.sum(
      opening,
      LeaveEntry.totalOf(Array.filter(entries, (each) => each.on < on)),
    );
    return [
      { kind: "forfeiture", on, amount: left },
      { kind: "accrual", on, amount: Decimal.make("5"), note: "Five days a year" },
    ];
  });

/** The leave rules of the host: no country's. */
const rules = LeaveRules.layer({
  "test.annual": LeaveRules.proportional({
    leave: Decimal.make("4"),
    per: Decimal.make("52"),
    rounding: new Rounding.RoundingPolicy({ mode: "half-even", scale: 4 }),
  }),
  "test.yearly": yearly,
  "test.broken": ({ days: { to } }) =>
    Effect.succeed([{ kind: "accrual", on: CalendarDate.addDays(to, 1), amount: Decimal.one }]),
});

/** HR and the chart it gives approvals, over the parties and companies of a database. */
export const servicesOn = <E>(
  database: Layer.Layer<Database, E>,
  localisation = Localisation.layerDefault,
) =>
  Layer.mergeAll(
    Hr.layer,
    Hr.layerTaxNumbers,
    Hr.layerLeave.pipe(Layer.provide(rules)),
    OrgChart.layer,
  ).pipe(
    Layer.provideMerge(layerVault),
    Layer.provideMerge(PartyDirectory.layer),
    Layer.provideMerge(EventRecorder.layer),
    Layer.provideMerge(Layer.merge(SqlNumberSequences.layer, SqlOutbox.layer())),
    Layer.provideMerge(SqlCompanies.layer),
    Layer.provideMerge(
      Layer.effectDiscard(
        Effect.orDie(Migrator.run([Foundation.module, PartyDirectory.module, Hr.module])),
      ),
    ),
    Layer.provideMerge(
      Layer.mergeAll(
        database,
        Id.layerSequential,
        Authorization.layerPermissive,
        localisation,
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

/** An hourly rate. */
export const hourly = (rate: string): EmploymentContract.Pay => ({
  per: "hour",
  rate: Money.make(Decimal.make(rate), Currency.make("AUD")),
  award: Option.none(),
});

/** So many hours a week, on no days in particular. */
export const weekly = (hours: string): EmploymentContract.WorkingHours => ({
  perWeek: Decimal.make(hours),
  pattern: Option.none(),
});

/** Starts a contract at 30 an hour for 38 hours a week. */
export const startContract = (
  employeeId: Employee.EmployeeId,
  startsOn: string,
  input: Pick<EmploymentContract.StartInput, "endsOn"> = {},
) =>
  EmploymentContracts.EmploymentContracts.use((contracts) =>
    contracts.start({
      employeeId,
      startsOn: day(startsOn),
      terms: { employmentType: "full-time", hours: weekly("38"), pay: hourly("30") },
      ...input,
    }),
  );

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
