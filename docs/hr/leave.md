# Leave

The kinds of leave a company gives, how much of it builds up, what was taken, how much there is, and what it would cost to pay it out.

Leave is a part of [human resources](README.md) that you choose to keep: it needs rules that only you can give it.

## Leave types

A `LeaveTypes` type is one kind of leave. Its `code` is what payroll names it by, and it is counted in hours or days. Neither changes.

| Field | What it says |
| --- | --- |
| `rule` | The name of the [rule](#the-rules) by which it builds up. A type without one changes only when you record something. |
| `isPaid` | Whether somebody is paid while they are away. |
| `countsAsService` | Whether the time away counts as time worked, for what leave builds up. As `isPaid` unless given. |
| `countsForRetirement` | Whether retirement contributions are due on what is paid for it. As `isPaid` unless given. Payroll reads it. |
| `isPaidOut` | Whether what is left is paid when the employment ends. That makes it a [liability](#what-it-would-cost), and part of `finalPay`. |
| `whenShort` | What happens when somebody takes more than there is: `refuse`, unless given, or `allow`, which lets the balance go below zero. |

## The ledger

`LeaveLedger` keeps an entry for each change of somebody's leave. The balance is what the entries come to, up to the end of a day, so it can always be explained. It is stored nowhere, and no entry ever changes.

| Kind         | What it is                                           | Made by               |
| ------------ | ---------------------------------------------------- | --------------------- |
| `accrual`    | Leave that built up.                                 | `accrue`              |
| `forfeiture` | Leave that was lost.                                 | `accrue`, or `record` |
| `taking`     | Leave that was taken, on the day away.               | `record`              |
| `payout`     | Leave that was paid instead.                         | `record`              |
| `adjustment` | A balance put right, or brought from another system. | `record`              |

```ts
import { Effect } from "effect";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import type * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as LeaveLedger from "@thomasfosterau/effect-biz/hr/LeaveLedger";
import * as LeaveTypes from "@thomasfosterau/effect-biz/hr/LeaveTypes";

const day = (on: string) => CalendarDate.CalendarDate.make(on);

export const firstFortnight = Effect.fnUntraced(function* (employeeId: Employee.EmployeeId) {
  const types = yield* LeaveTypes.LeaveTypes;
  const ledger = yield* LeaveLedger.LeaveLedger;
  const annual = yield* types.create({
    code: "annual",
    name: "Annual leave",
    unit: "hour",
    rule: "acme.annual",
    isPaid: true,
    isPaidOut: true,
  });

  // Everybody the company employed on one of these days.
  yield* ledger.accrue({ days: { from: day("2026-02-02"), to: day("2026-02-15") } });

  yield* ledger.record({
    employeeId,
    leaveTypeId: annual.id,
    kind: "taking",
    on: day("2026-02-16"),
    amount: Decimal.make("3.8"),
  });

  return yield* ledger.balances(employeeId, day("2026-02-16"));
});

console.log(Effect.isEffect(Effect.flatMap(Effect.never, firstFortnight))); // true
```

`record` takes an amount as how much is taken, paid out or lost. Only an adjustment may be less than zero. A taking or a payout that would leave less than nothing on that day, or on any day after it, is refused (`hr.leave-short`), unless the type allows it.

To take back what you recorded, `reverse` the entry. `statement` gives the balance before some days, each change on them, and the balance after.

## Building up

Nothing builds up by itself. Call `accrue` for each pay period, from your pay run or on a schedule of your own, with the days it covers.

It goes by the ordinary hours of everybody's [contract](README.md#employment-contracts), segment by segment, less any leave that doesn't count as service. A contract without a `pattern` is taken as a fifth of the week on each day from Monday to Friday. Where you know the hours that were worked, as you must for a casual, give them:

```ts
import { Effect } from "effect";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import type * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as LeaveLedger from "@thomasfosterau/effect-biz/hr/LeaveLedger";

const day = (on: string) => CalendarDate.CalendarDate.make(on);

export const worked = (employeeId: Employee.EmployeeId) =>
  LeaveLedger.LeaveLedger.use((ledger) =>
    ledger.accrue({
      days: { from: day("2026-02-02"), to: day("2026-02-15") },
      employees: [{ employeeId, hours: [{ on: day("2026-02-02"), hours: Decimal.make("41.5") }] }],
    }),
  );

console.log(Effect.isEffect(Effect.flatMap(Effect.never, worked))); // true
```

Give the hours of a day, or of several under one of them: what matters is which segment of the contract the day is in.

**Accrue the same days again when something about them has changed.** Only the difference is recorded, and nothing is when nothing did, so a pay run may be repeated. Do it:

- when a contract's event says [`isBackdated`](README.md#back-pay), for each period from the day that changed;
- when unpaid leave was recorded, or taken back, for days that were accrued already;
- for the periods after it too, where a rule goes by the balance before, such as one that caps it.

Accrue by the same periods each time: days that share only some with an earlier call are refused (`hr.leave-accrual-overlap`). Each employee is done on their own, so when one is refused, those before them are done. Somebody whose employment was moved off those days isn't among everybody any more, so name them.

## The rules

How much leave somebody is due is a matter of law, of an agreement or of what a company chose, so no rule is built in. Fill `LeaveRules` with the rules by name, from a locale package or of your own:

```ts
import { Effect } from "effect";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as LeaveRules from "@thomasfosterau/effect-biz/hr/LeaveRules";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";

// Five days at once, on the first of January.
const yearly: LeaveRules.Rule = ({ days }) => {
  const on = CalendarDate.CalendarDate.make(`${days.to.slice(0, 4)}-01-01`);
  return Effect.succeed(
    days.from <= on
      ? [{ kind: "accrual", on, amount: Decimal.make("5"), note: "Five days a year" }]
      : [],
  );
};

export const rules = LeaveRules.layer({
  // Four weeks for each 52 that are worked.
  "acme.annual": LeaveRules.proportional({
    leave: Decimal.make("4"),
    per: Decimal.make("52"),
    rounding: new Rounding.RoundingPolicy({ mode: "half-even", scale: 4 }),
  }),
  "acme.care": yearly,
});
```

A rule is given the days, the terms and hours on them, the balance before them, and whatever else changed it on them. It answers with what built up or was lost, each on one of those days. It is asked again when the past has changed, and then answers for all of the days, not for what is new. A rule that answers for another day, or that isn't there, is refused (`hr.leave-rule-broken`), and a type can't name one that isn't there.

Where a rule depends on a state or a province, it reads the `region` in the contract's terms. Without one, somebody is under the law of their company's `country`.

## What it would cost

`liability` gives the balance of each leave that is paid out, for everybody who has some, and what it is worth at the rate of the day: enough to work out a provision for your [ledger](../ledger/README.md). Somebody who has left is valued at the rate of their last day, until you record the payout.

An hour of a salary is worth the yearly rate over 52 weeks of the contract's hours, and a day is an average day that they work. It is rounded as the company rounds. Your law may value leave in another way, so check before you pay by it.

`finalPay` has the same leave as it stands on somebody's last day. Accrue up to that day first.

## Permissions

`leave:accrue`, `leave:record`, `leave:read`, `leave:list` and `leave:value` are about `LeaveAccount::"<employee id>"`, so a policy can let people read their own. `reverse`, `find` and `liability` are about everybody's (`"*"`). `leave:value` shows what people are paid.

Leave types have the usual `leave-type:create`, `read`, `list`, `update`, `archive` and `restore`.

An entry can show that somebody was ill. Its `note` is annotated as [health data](../core/extensions.md), and the event `hr.leave-entry.recorded` has only the ids of the entry and the employee.

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./hr/LeaveTypes`, `./hr/LeaveLedger` | The services, their `actions`, and the `make` and `Implementation` of a provider. |
| `./hr/LeaveType`, `./hr/LeaveEntry` | The entities and the commands' inputs, and `LeaveEntry.valueOf`. |
| `./hr/LeaveRules` | The port to fill, `proportional`, and the arithmetic that a provider shares. |
| `./hr/LeaveTypeEvent`, `./hr/LeaveEntryEvent` | The events, and their `auditTrail` lists. |
| `./hr/LeaveHttpApi`, `./hr/LeaveRpc` | The services over [JSON:API and RPC](../core/api.md), in a group of their own, `leave`. |
