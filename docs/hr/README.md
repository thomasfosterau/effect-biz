# Human resources

Who works for a company, where they are in it, who they report to, the terms they are employed on, and what is to be done when they start or leave.

Every command and read is authorised by effect-auth's `Authorizer`: install `@thomasfosterau/effect-auth`, an optional peer of the package.

## Example

```ts
import { Effect, Option } from "effect";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Departments from "@thomasfosterau/effect-biz/hr/Departments";
import * as Employees from "@thomasfosterau/effect-biz/hr/Employees";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";

export const team = Effect.gen(function* () {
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

console.log(Effect.isEffect(team)); // true
```

It says nothing of who keeps them. The host provides that:

- **In your own database.** `@thomasfosterau/effect-biz-orm` stores them in Postgres, SQLite or Cloudflare D1. [Its guide](../orm/hr.md) runs this same program.
- **Somewhere else.** Each service has a `make` that takes what a provider does ([Providers](../core/providers.md)).

## Employees

An employee is one person's employment by one company. Who they are (their name and contact details) stays in their [party](../party/README.md), which must be a person. `hire` gives the party the role `employee`.

`hire` numbers them by the company's [number sequence](../core/numbering.md) for `Employee.documentType`, or keeps the `number` you give, for people who have one already.

Somebody may work for several of a tenant's companies, but has one employment by each on any day. A person who comes back is hired again, from a day after their last, and has a new employee record.

### Status

The status is worked out, not stored. `Employee.statusOn(employee, day)` says where the employment stands on a day, in the company's own time zone:

| Status       | When                                                                              |
| ------------ | --------------------------------------------------------------------------------- |
| `pre-start`  | Before `startsOn`.                                                                |
| `active`     | From `startsOn` to `endsOn`, which is the last day they work.                     |
| `on-leave`   | The same, while `isOnLeave` is set: for a long time away, such as parental leave. |
| `terminated` | After `endsOn`.                                                                   |

So you can `hire` and `terminate` ahead of time, and nothing has to run on the day. `reinstate` takes a last day back. `find({ employedOn })` lists those who work for the company on a day.

## Departments and positions

A department has a `code` that [approval policies](../workflow/approvals.md) name it by, and that never changes. It may be part of another, and may have a head.

A position is a job: a title, the department it is in, the position it reports to, and a `budget` of full-time people, such as `1.5`. Several people may hold one. Putting somebody in a position also puts them in its department, unless you say which.

Neither can be archived while it is in use.

## Who reports to whom

An employee's manager is the first of these who works for the business today:

1. The `managerId` they were given.
2. Whoever holds the position that theirs reports to, or the next one above it that is filled. Where two people hold it, the position doesn't say which, and this step gives nobody.
3. The head of their department, or of the one it is part of, and so on up.

So changing somebody's department changes who they report to, and when a manager leaves, the next one up takes over the day after. `managersOf` gives everybody above an employee, and `reportsOf` those directly under one. `Reporting.managerOf` is the same rule as a pure function.

A manager, or a department's head, may work for another of the tenant's companies.

## Employment contracts

`EmploymentContracts` keeps the terms somebody is employed on, so that payroll and leave always go by those of the day they are about. Each example here asks for the service, as `team` does.

```ts
import { Effect, Option } from "effect";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Money from "@thomasfosterau/effect-biz/Money";
import type * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as EmploymentContracts from "@thomasfosterau/effect-biz/hr/EmploymentContracts";

const day = (on: string) => CalendarDate.CalendarDate.make(on);
const salary = (amount: string) => ({
  per: "year" as const,
  rate: Money.make(Decimal.make(amount), Currency.make("AUD")),
  award: Option.none(),
});

export const payRise = Effect.fnUntraced(function* (employeeId: Employee.EmployeeId) {
  const contracts = yield* EmploymentContracts.EmploymentContracts;
  const { id } = yield* contracts.start({
    employeeId,
    startsOn: day("2026-02-02"),
    terms: {
      employmentType: "full-time",
      hours: { perWeek: Decimal.make("38"), pattern: Option.none() },
      pay: salary("90000"),
    },
  });
  yield* contracts.vary(id, {
    effectiveFrom: day("2026-03-16"),
    changes: { pay: salary("95000") },
  });

  // Two segments: 1 to 15 March on 90,000, and 16 to 31 March on 95,000.
  return yield* contracts.between({
    employeeIds: [employeeId],
    days: { from: day("2026-03-01"), to: day("2026-03-31") },
  });
});

console.log(Effect.isEffect(Effect.flatMap(Effect.never, payRise))); // true
```

An employee has one contract at most on any day. It covers no day on which the company doesn't employ them, so when you `terminate` somebody their contract needs no end. `end` is for a contract that ends while the employment goes on, and a new one may start the day after.

### The terms

| Term | What it is |
| --- | --- |
| `employmentType` | `full-time`, `part-time`, `casual`, `fixed-term` or `contractor`. What follows from it is for payroll and leave to say. |
| `hours` | The ordinary hours `perWeek`, and the `pattern` they are worked in, where that is settled: the hours of each day, over one week or several. The pattern's weeks must come to `perWeek` on average. `EmploymentContract.hoursOn` gives the hours of a day. |
| `pay` | A rate `per` year or hour, and the award or agreement classification it is set by, if any. |
| `payCalendar`, `leaveProfile`, `retirementFund` | The names that payroll and the leave rules know these by. |
| `probationEndsOn`, `notice` | The last day of probation, and the notice that either side gives. |
| `region` | The country, and the state or province, whose rules they are under, where it isn't just the company's country. |

An award is a reference only: its rates are kept elsewhere.

### Variations

`vary` changes some of the terms from a day on, past or to come. A variation keeps only what it changed, and the terms of a day are worked out from all of those up to it. So if the hours change from February after a pay rise from March was entered, March has the new hours and the new pay.

To put a mistake right, vary the contract again from the same day: the last one entered counts. Archive a contract that should not have been.

### Back pay

Every event of a contract says whether it changed a day that is past already, with `isBackdated`. `hr.contract.varied` also has the `variationId`, and the variation in the contract has its `effectiveFrom`: work out the pay from that day again, with `between`, and pay the difference. A change that isn't back-dated can still be of days you paid in advance.

## Leaving

`terminate` also takes a `departure`: the `kind` (a resignation, a redundancy, a dismissal, the end of a contract, a retirement, a death, or other) and the reason that was given. Call `terminate` again to put either right. `reinstate` forgets it.

`finalPay` gives what payroll settles with somebody who was given a last day: that day, the departure, and the terms on it, notice included. Read it on `hr.employee.terminated`, and again when `hr.employee.updated` names `endsOn` or `departure`. Where the host keeps [leave](leave.md), it also has what is left of each leave that is paid out.

The departure is not part of the employee, as many people may read those. `finalPay` takes a permission of its own.

## Leave

`LeaveTypes` and `LeaveLedger` keep the kinds of leave a company gives, and how much of each everybody has. The rules by which it builds up are yours to give. `LeaveRequests` is how people ask for it and managers approve it. [Leave](leave.md) has a guide of its own.

## Checklists

A `ChecklistTemplates` template says what is to be done for everybody who starts (`onboarding`) or leaves (`offboarding`), or only for those of a department and its parts, or of a position. Each of its tasks has a role, which is your own name for who does it, a number of days before (less than 0) or after the person's first or last day, and the documents that must be in.

```ts
import { Effect } from "effect";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Checklists from "@thomasfosterau/effect-biz/hr/Checklists";
import * as ChecklistTemplates from "@thomasfosterau/effect-biz/hr/ChecklistTemplates";

export const welcome = Effect.gen(function* () {
  const templates = yield* ChecklistTemplates.ChecklistTemplates;
  yield* templates.create({
    kind: "onboarding",
    name: "Everybody who starts",
    tasks: [
      { title: "Order a laptop", role: "it", dueAfter: -7, documents: [] },
      { title: "Collect the forms", role: "hr", dueAfter: 0, documents: ["Tax declaration"] },
    ],
  });
});

export const overdue = Effect.gen(function* () {
  const checklists = yield* Checklists.Checklists;
  return yield* checklists.find({ overdueOn: CalendarDate.CalendarDate.make("2026-02-09") });
});

console.log(Effect.isEffect(welcome), Effect.isEffect(overdue)); // true true
```

When somebody is hired or given a last day, a checklist starts from each template that is for where they are then. A provider does this with a subscriber, which the host gives to its `Dispatcher`. `start` starts one by hand. A checklist keeps the tasks it started with, whatever becomes of the template. Its days follow the person's first or last day, and it is cancelled when they are reinstated, for a leaving, or archived.

`complete` takes the names of the documents that are in, and refuses a task that lacks one. It doesn't look at any file: keep those with [attachments](../core/records.md#attachments). `waive` says that a task need not be done, and `reopen` takes either back.

Nothing runs on the day a task is due. To remind people, call `find({ overdueOn: today })` on a schedule of your own, and `Checklist.overdueTasks` for the tasks. The events `hr.checklist.*` say when one starts, moves, is completed or is cancelled, and what came of each task.

## Personal details

`PersonalRecords` keeps what few people may see of an employee: their `dateOfBirth` and `emergencyContacts`. It is apart from the employee, under permissions of its own, so whoever may list employees sees none of it. `set` changes what you give and leaves the rest, and `get` gives `None` for somebody who has no details yet.

### Tax numbers

`TaxNumbers` keeps an employee's tax number, and only if you choose to: it is a service that you provide yourself, over a [`SecretStore`](../core/secrets.md) that encrypts what it keeps. Check that your law lets you hold the numbers, and for how long.

- **The number is in the secret store alone.** The employee's record has its scheme (`"AU.TFN"`) and a reference to it. `get` gives those.
- **`reveal` gives the number**, as a `Redacted`, to whoever has `tax-number:reveal`.
- **The scheme's own rules check it**: those of your [`IdentifierSchemes`](../core/localisation.md). A number that breaks them is refused without being repeated.
- **`check` says whether `set` would take a number**, and keeps nothing. Numbers from another system come in through [an import](../imports/README.md#secrets).
- **`remove` deletes it for good.** Call it when you may no longer hold the number: ending somebody's employment does not.

## Permissions

Whoever decides who reports to whom also decides who approves what they ask for. Give these with care: `employee:assign`, `employee:terminate`, `department:update`, `position:update`.

`employee:read-final-pay` shows why somebody left, and what they were paid. `employment-contract:read` and `employment-contract:list` show what people are paid. `asOf` and `between` take `list`.

Anybody with `checklist:complete` may complete any task, whatever its role: to let people do only their own, check the role before you call.

Reading employees gives neither `personal-record:read` nor `tax-number:read`, and `tax-number:read` only says whether there is a number: `tax-number:reveal` is for whoever runs payroll.

`hire` also needs `party:read` of the person, and `party:update` unless they have the role already.

## Personal data

Events carry ids, a department's code, the names of changed fields and whether the past changed, and never a date, a name or anything else about the person. An employee's dates and leave, the terms of a contract, the day a checklist goes by, and all of their personal details, are annotated as [personal data](../core/extensions.md).

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./hr/Employees`, `./hr/EmploymentContracts`, `./hr/Departments`, `./hr/Positions` | The services, their `actions`, and the `make` and `Implementation` of a provider. |
| `./hr/Employee`, `./hr/EmploymentContract`, `./hr/Department`, `./hr/Position` | The entities and the commands' inputs, `Employee.statusOn`, and `EmploymentContract.segmentsOf`. |
| `./hr/FinalPay` | What payroll settles with somebody who leaves. |
| `./hr/ChecklistTemplates`, `./hr/Checklists` | The services of checklists, in the same way. |
| `./hr/ChecklistTemplate`, `./hr/Checklist` | The entities and the commands' inputs, `Checklist.dueOn`, `statusOf` and `overdueTasks`. |
| `./hr/PersonalRecords`, `./hr/PersonalRecord` | The service of personal details, and the entity. |
| `./hr/TaxNumbers`, `./hr/TaxNumber` | The service of tax numbers, for a host that keeps them, and where one is. |
| `./hr/LeaveTypes`, `./hr/LeaveLedger`, `./hr/LeaveRules` and the rest of `./hr/Leave*` | [Leave](leave.md#entry-points). |
| `./hr/Reporting` | The rule of who reports to whom. |
| `./hr/DepartmentImporter`, `./hr/PositionImporter`, `./hr/EmployeeImporter`, `./hr/EmploymentContractImporter`, `./hr/PersonalRecordImporter`, `./hr/TaxNumberImporter` | Bring a company's people in from files, for [imports](../imports/README.md#a-companys-people). |
| `./hr/EmployeeEvent`, `./hr/EmploymentContractEvent`, `./hr/ChecklistTemplateEvent`, `./hr/ChecklistEvent`, `./hr/DepartmentEvent`, `./hr/PositionEvent`, `./hr/PersonalRecordEvent`, `./hr/TaxNumberEvent` | The events, and their `auditTrail` lists for `AuditTrail.subscriber`. |
| `./hr/HttpApi`, `./hr/Rpc` | The services over [JSON:API and RPC](../core/api.md). `./hr/HttpApi` needs `@thomasfosterau/effect-jsonapi`, an optional peer. `asOf` is `contract.segments` of one day. Tax numbers are in groups of their own, `TaxNumberGroup` and `TaxNumberRpcs`: add them only if you mean to serve the numbers. |
