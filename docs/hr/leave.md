# Leave

The kinds of leave a company gives, how much of it builds up, what was taken, how much there is, what it would cost to pay it out, and who asks to be away.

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
| `whenShort` | What happens when somebody takes more than there is. `refuse`, unless given, lets nobody. `warn` lets them, and notes on a [request](#requests) how much is lacking. `allow` lets them without a word. |

## The ledger

`LeaveLedger` keeps an entry for each change of somebody's leave. The balance is what the entries come to, up to the end of a day, so it can always be explained. It is stored nowhere, and no entry ever changes.

| Kind         | What it is                                           | Made by                |
| ------------ | ---------------------------------------------------- | ---------------------- |
| `accrual`    | Leave that built up.                                 | `accrue`               |
| `forfeiture` | Leave that was lost.                                 | `accrue`, or `record`  |
| `taking`     | Leave that was taken, on the day away.               | `record`, or a request |
| `payout`     | Leave that was paid instead.                         | `record`               |
| `adjustment` | A balance put right, or brought from another system. | `record`               |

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

`record` takes an amount as how much is taken, paid out or lost. Only an adjustment may be less than zero. A taking or a payout that would leave less than nothing on that day, or on any day after it, is refused (`hr.leave-short`), unless the type lets it.

To take back what you recorded, `reverse` the entry. What an approved [request](#requests) took is refused (`hr.leave-not-reversible`): cancel the request instead. `statement` gives the balance before some days, each change on them, and the balance after.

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

Australia's are in [`./au/Leave`](../au/leave.md).

Where a rule depends on a state or a province, it reads the `region` in the contract's terms. Without one, somebody is under the law of their company's `country`.

## Requests

`LeaveRequests` is how people ask for leave. Somebody drafts a request and submits it, and whoever your [approval policy](../workflow/approvals.md) names says yes or no.

```ts
import { Effect } from "effect";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import type * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as LeaveRequests from "@thomasfosterau/effect-biz/hr/LeaveRequests";
import type * as LeaveType from "@thomasfosterau/effect-biz/hr/LeaveType";

const day = (on: string) => CalendarDate.CalendarDate.make(on);

export const askForEaster = Effect.fnUntraced(function* (
  employeeId: Employee.EmployeeId,
  leaveTypeId: LeaveType.LeaveTypeId,
) {
  const requests = yield* LeaveRequests.LeaveRequests;
  const { id, days } = yield* requests.create({
    employeeId,
    leaveTypeId,
    from: day("2026-04-02"),
    to: day("2026-04-07"),
    // Only the afternoon of the first day.
    partDays: [{ on: day("2026-04-02"), hours: Decimal.make("3.8") }],
  });
  // In New South Wales, for somebody who works from Monday to Friday: the 2nd and the 7th.
  yield* Effect.log(days);

  return yield* requests.submit(id);
});

console.log(typeof askForEaster); // "function"
```

`days` is what the request takes: each day that they ordinarily work by their [contract](README.md#employment-contracts), without public holidays, and how much leave that is. Holidays are those of your [`HolidayCalendars`](../core/localisation.md), for the `region` in the contract's terms, or for the company's `country`. A day of which only a part is a holiday counts as worked: make it a part day. The days are worked out when the request is drafted or changed, and once more when it is submitted.

| Status      | What it means                                  | What can be done             |
| ----------- | ---------------------------------------------- | ---------------------------- |
| `draft`     | Nobody was asked yet.                          | `update`, `submit`, `cancel` |
| `submitted` | It waits for an approval.                      | `revise`, `cancel`           |
| `approved`  | The leave is taken from the balance.           | `cancel`, `confirm`          |
| `rejected`  | The approval request says why.                 | `revise`, `cancel`           |
| `taken`     | Payroll has paid it.                           | Nothing.                     |
| `cancelled` | It was given up, and the balance has it again. | Nothing.                     |

**Who approves it** is up to the company's policy for `LeaveRequest`, which is given the code of the employee's department as the attribute `department`. Without a policy, or where it asks for nobody, a request is approved at once. For the manager of whoever asks, use `{ kind: "manager" }`: that is the manager of the account that calls `submit`, so have people submit their own.

**Submitting checks the balance**, as the leave type's `whenShort` says. It counts what is in the ledger and what the employee's other submitted requests wait for, and not what will build up until then, so have a type `warn` where people ask well ahead. What is lacking is in `shortBy`, for whoever approves it. Days that another of their requests is for are refused (`hr.leave-request-overlap`), unless both are parts of a day that fit together.

**Approving records a `taking`** for each of the days, whose `source` is the request. When payroll has paid the leave, have it call `confirm` with the pay run. After that the request can't be cancelled: record an adjustment instead. Nothing changes an approved request by itself. When a contract ends earlier or its hours change, cancel the request and make another.

A medical certificate, or another document, is an [attachment](../core/records.md) of the request.

`calendar` says who of the company, or of a department and its parts, is away on which days, by approved leave. It leaves out which leave it is and why, so a whole team may see it.

## What it would cost

`liability` gives the balance of each leave that is paid out, for everybody who has some, and what it is worth at the rate of the day: enough to work out a provision for your [ledger](../ledger/README.md). Somebody who has left is valued at the rate of their last day, until you record the payout.

An hour of a salary is worth the yearly rate over 52 weeks of the contract's hours, and a day is an average day that they work. It is rounded as the company rounds. Your law may value leave in another way, so check before you pay by it.

`finalPay` has the same leave as it stands on somebody's last day. Accrue up to that day first.

## Permissions

`leave:accrue`, `leave:record`, `leave:read`, `leave:list` and `leave:value` are about `LeaveAccount::"<employee id>"`, so a policy can let people read their own. `reverse`, `find` and `liability` are about everybody's (`"*"`). `leave:value` shows what people are paid.

`leave-request:request`, `cancel`, `read`, `list` and `confirm` are about the same `LeaveAccount`, so let people have the first four on their own. To list their own, they give `employeeIds` (`employeeId` over HTTP): without it, `list` is about everybody's (`"*"`), as `calendar` always is. To submit one takes `approval-request:request` too, and to cancel or revise what somebody else submitted takes `approval-request:withdraw`.

Leave types have the usual `leave-type:create`, `read`, `list`, `update`, `archive` and `restore`.

An entry or a request can show that somebody was ill. The `note` of each is annotated as [health data](../core/extensions.md), and the events `hr.leave-entry.recorded` and `hr.leave-request.created`, `updated`, `submitted`, `approved`, `rejected`, `cancelled` and `taken` have only ids.

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./hr/LeaveTypes`, `./hr/LeaveLedger` | The services, their `actions`, and the `make` and `Implementation` of a provider. |
| `./hr/LeaveType`, `./hr/LeaveEntry` | The entities and the commands' inputs, and `LeaveEntry.valueOf`. |
| `./hr/LeaveRequests`, `./hr/LeaveRequest` | The service for requests, and the entity, with `awayOn` and `lacking`, the arithmetic that a provider shares. |
| `./hr/LeaveRules` | The port to fill, `proportional`, and the arithmetic that a provider shares. |
| `./hr/LeaveTypeEvent`, `./hr/LeaveEntryEvent`, `./hr/LeaveRequestEvent` | The events, and their `auditTrail` lists. |
| `./hr/LeaveHttpApi`, `./hr/LeaveRpc` | The services over [JSON:API and RPC](../core/api.md), in a group of their own, `leave`. |
| `./hr/LeaveRequestHttpApi`, `./hr/LeaveRequestRpc` | The same for requests, in the group `leave-requests`. |
