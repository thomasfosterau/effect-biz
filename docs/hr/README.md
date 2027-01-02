# Human resources

Who works for a company, where they are in it, and who they report to.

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

## Permissions

Whoever decides who reports to whom also decides who approves what they ask for. Give these with care: `employee:assign`, `employee:terminate`, `department:update`, `position:update`.

`hire` also needs `party:read` of the person, and `party:update` unless they have the role already.

## Personal data

Events carry ids, a department's code and the names of changed fields, and never a date, a name or anything else about the person. An employee's dates and leave are annotated as [personal data](../core/extensions.md).

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./hr/Employees`, `./hr/Departments`, `./hr/Positions` | The services, their `actions`, and the `make` and `Implementation` of a provider. |
| `./hr/Employee`, `./hr/Department`, `./hr/Position` | The entities and the commands' inputs, and `Employee.statusOn`. |
| `./hr/Reporting` | The rule of who reports to whom. |
| `./hr/EmployeeEvent`, `./hr/DepartmentEvent`, `./hr/PositionEvent` | The events, and their `auditTrail` lists for `AuditTrail.subscriber`. |
| `./hr/HttpApi`, `./hr/Rpc` | The services over [JSON:API and RPC](../core/api.md). `./hr/HttpApi` needs `@thomasfosterau/effect-jsonapi`, an optional peer. |
