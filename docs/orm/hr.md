# Human resources, in your database

`@thomasfosterau/effect-biz-orm/hr/Hr` is a provider of [human resources](../hr/README.md): it keeps employees, their contracts and checklists, departments and positions in Postgres, SQLite or Cloudflare D1.

Install `@thomasfosterau/effect-auth` too, an optional peer of the package.

## Example

`Hr.layer` provides the module's services, over the tables that `Hr.module` makes. `team` is the module's own example, which knows nothing of either:

```ts
import { Effect, Layer, Option } from "effect";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Country from "@thomasfosterau/effect-biz/Country";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Departments from "@thomasfosterau/effect-biz/hr/Departments";
import * as Employees from "@thomasfosterau/effect-biz/hr/Employees";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PartyDirectory from "@thomasfosterau/effect-biz-orm/party/PartyDirectory";
import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
import * as SqlCompanies from "@thomasfosterau/effect-biz-orm/sql/SqlCompanies";
import * as SqlNumberSequences from "@thomasfosterau/effect-biz-orm/sql/SqlNumberSequences";
import * as SqlOutbox from "@thomasfosterau/effect-biz-orm/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
import * as Hr from "@thomasfosterau/effect-biz-orm/hr/Hr";

const team = Effect.gen(function* () {
  const parties = yield* Parties.Parties;
  const departments = yield* Departments.Departments;
  const employees = yield* Employees.Employees;

  const hire = Effect.fnUntraced(function* (givenName: string, number: string) {
    const { id } = yield* parties.create({
      details: new Party.Person({
        givenName,
        familyName: Option.none(),
        preferredName: Option.none(),
      }),
    });
    return yield* employees.hire({
      partyId: id,
      startsOn: CalendarDate.CalendarDate.make("2026-02-02"),
      number: NumberSequence.DocumentNumber.make(number),
    });
  });

  const ana = yield* hire("Ana", "E-1");
  const lee = yield* hire("Lee", "E-2");
  const sales = yield* departments.create({ code: "sales", name: "Sales", headId: ana.id });
  yield* employees.assign(lee.id, { departmentId: Option.some(sales.id) });

  const managers = yield* employees.managersOf(lee.id);
  return managers.map(({ number }) => number);
});

const layer = Hr.layer.pipe(
  Layer.provideMerge(PartyDirectory.layer),
  Layer.provideMerge(EventRecorder.layer),
  Layer.provideMerge(Layer.merge(SqlNumberSequences.layer, SqlOutbox.layer())),
  Layer.provideMerge(SqlCompanies.layer),
  Layer.provideMerge(SqlUnitOfWork.layer()),
  Layer.provideMerge(Testing.layerSqlite), // your own database instead
  Layer.provideMerge(
    Layer.mergeAll(
      Id.layer,
      Localisation.layerDefault,
      Extension.layer([]),
      Authorization.layerPermissive, // allows everything: give your own policies instead
    ),
  ),
);

const company = Company.create({
  legalName: "Example Pty Ltd",
  tradingName: Option.none(),
  registrations: [],
  baseCurrency: Currency.make("AUD"),
  country: Country.CountryCode.make("AU"),
  locale: "en-AU",
  timeZone: "Australia/Sydney",
  fiscalYearStart: new Company.FiscalYearStart({ month: 7, day: 1 }),
  rounding: new Rounding.RoundingPolicy({ mode: "half-even", scale: 2 }),
});

Effect.runPromise(
  Migrator.run([Foundation.module, PartyDirectory.module, Hr.module]).pipe(
    Effect.andThen(company),
    Effect.flatMap(({ id }) => Tenancy.withCompany(team, id)),
    Effect.provide(layer),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Authorization.withActor(),
    Auth.System.provide("example"),
  ),
).then(console.log); // [ 'E-1' ]
```

Run the migrations with those of the host's other modules, before anything uses the services ([Migrations](../sql/migrations.md)). It reads parties through their service, [as a system principal](reading-others.md): allow `hr.look-up` `party:read` and `party:list`, which `Hr.lookUp` lists.

To number employees as they are hired, define a `NumberSequence` for `Employee.documentType` in each company.

## Approvals by manager

`OrgChart.layer` is the `OrgChart` that [approvals](../workflow/approvals.md) ask who somebody's manager is, and who heads a department:

```ts
import { Layer } from "effect";
import * as Workflow from "@thomasfosterau/effect-biz-orm/workflow/Workflow";
import * as OrgChart from "@thomasfosterau/effect-biz-orm/hr/OrgChart";

export const approvals = Workflow.layer.pipe(Layer.provide(OrgChart.layer));

console.log(Layer.isLayer(approvals)); // true
```

It finds people by the accounts linked to their parties (`Parties.linkAccount`), and answers for the company that approval is asked in. Where a manager has no account, or it isn't clear who is meant, it names nobody, and the approval is refused rather than sent to somebody else.

## Checklists that start by themselves

Give `HrSubscriber.followEmployees` to the host's `Dispatcher`. It starts the [checklists](../hr/README.md#checklists) of somebody who is hired or is to leave, moves them with the first or last day, and cancels them when that is off. Without it, checklists start only by hand.

## Tax numbers

`Hr.layer` keeps no tax number. To keep them, provide `Hr.layerTaxNumbers` too, over a [`SecretStore`](../core/secrets.md), such as [the one that encrypts them in your database](../core/secrets.md#in-your-database):

```ts
import { Layer } from "effect";
import * as SecretStore from "@thomasfosterau/effect-biz/SecretStore";
import * as Hr from "@thomasfosterau/effect-biz-orm/hr/Hr";

export const taxNumbers = Hr.layerTaxNumbers.pipe(
  Layer.provide(SecretStore.layerMemory), // for tests: give one that encrypts
);

console.log(Layer.isLayer(taxNumbers)); // true
```

Each number is stored under a new reference before the database names it, so a command that fails overwrites nothing. A number that is replaced is then deleted. Where the store refuses that, the command still succeeds and logs a warning with the old `reference`: delete that one yourself. If the database's answer to the commit is lost, `set` fails with `Unavailable` and logs the new `reference`: check whether the employee's record has it, and delete it from the store if not. `remove` deletes the number first, and fails if the store does, so call it again.

## Leave

`Hr.layer` keeps no leave. To keep [leave](../hr/leave.md), provide `Hr.layerLeave` too, over the rules by which it builds up:

```ts
import { Layer } from "effect";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as LeaveRules from "@thomasfosterau/effect-biz/hr/LeaveRules";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Hr from "@thomasfosterau/effect-biz-orm/hr/Hr";

export const leave = Hr.layerLeave.pipe(
  Layer.provide(
    LeaveRules.layer({
      "acme.annual": LeaveRules.proportional({
        leave: Decimal.make("4"),
        per: Decimal.make("52"),
        rounding: new Rounding.RoundingPolicy({ mode: "half-even", scale: 4 }),
      }),
    }),
  ),
);

console.log(Layer.isLayer(leave)); // true
```

Each employee's accrual is one transaction, so a period of many people is many of them. It is safe to start again after a failure.

### Leave requests

For [requests](../hr/leave.md#requests), provide `Hr.layerLeaveRequests`. It needs `Approvals`, which [`Workflow.layer`](workflow.md) has, and your `HolidayCalendars`:

```ts
import { Layer } from "effect";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Hr from "@thomasfosterau/effect-biz-orm/hr/Hr";
import * as OrgChart from "@thomasfosterau/effect-biz-orm/hr/OrgChart";
import * as Workflow from "@thomasfosterau/effect-biz-orm/workflow/Workflow";

export const requests = Hr.layerLeaveRequests.pipe(
  Layer.provide(Workflow.layer),
  Layer.provide(OrgChart.layer),
  // Knows no holidays: give the locales of the countries you work in.
  Layer.provide(Localisation.layerDefault),
);

console.log(Layer.isLayer(requests)); // true
```

Give `HrSubscriber.applyLeaveDecisions` to the host's `Dispatcher` too. It takes each decision to its request, and the days from the balance: without it, a request stays `submitted`. An event that comes twice, or for a request that was revised since, changes nothing.

## Merged parties

Give `HrSubscriber.repointMerged` to the host's `Dispatcher`. When a person's two parties are merged, it moves their employments to the one that is left. If both were employed by one company at once, end or archive the employment that isn't theirs.

## How it is kept

- **One row for each** employee, department and position, in `effect_biz_hr_employees`, `_departments` and `_positions`.
- **A contract is one row** in `effect_biz_hr_contracts`, with the terms it started on and its variations as JSON. The terms of a day are never stored.
- **Each change of leave is one row** in `effect_biz_hr_leave_entries`, as a whole number of millionths of an hour or a day, which every database adds up exactly. A balance is added up when it is asked for. Leave types are in `effect_biz_hr_leave_types`.
- **A leave request is one row** in `effect_biz_hr_leave_requests`, with its days as JSON. What an approved one took is in the entries, which name it as their source.
- **Why somebody left** is in `effect_biz_hr_departures`, apart from the employee. Its row is archived when they are reinstated.
- **A checklist is one row** in `effect_biz_hr_checklists`, with its tasks as JSON and the day the next one is due, which is indexed. Templates are in `effect_biz_hr_checklist_templates`.
- **Changes to the chart, to contracts and to leave take turns.** Each command first updates the tenant's one row in `effect_biz_hr_charts`, so that two at once can't make two people each other's manager, hire somebody twice, give them two contracts for a day, take the last of their leave twice, be away twice on one day, or start a checklist twice. The later one runs again.
- **Numbers and codes** are unique within a company, a code whatever its case, and archived records keep theirs.
- **The status and who reports to whom** are worked out when they are asked for, and never stored.
- **Personal details** are in `effect_biz_hr_personal_records`, as they are: encrypt the database's disk, and limit who can query it. `effect_biz_hr_tax_numbers` has where each tax number is, never the number.
- **Ids** are UUIDs. Any other is `NotFound`.
