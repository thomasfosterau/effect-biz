# Leave in Australia

The rules by which leave builds up under the National Employment Standards and the states' long service leave Acts, for [the leave ledger](../hr/leave.md). They are the law's minimum: an award, an agreement or a contract can give more, and then the rule is yours to write.

## Setting up

Give `LeaveRules` the rules, with any of your own, and create the leave types for each company:

```ts
import { Effect } from "effect";
import * as Leave from "@thomasfosterau/effect-biz/au/Leave";
import * as LeaveRules from "@thomasfosterau/effect-biz/hr/LeaveRules";
import * as LeaveTypes from "@thomasfosterau/effect-biz/hr/LeaveTypes";

export const layer = LeaveRules.layer(Leave.rules);

// Run it as the company that the types are for.
export const start = LeaveTypes.LeaveTypes.use(({ create }) =>
  Effect.forEach(Leave.types, (type) => create(type)),
);

console.log(Leave.types.length); // 10
```

`Leave.types` is a list to change before you create anything: a type's unit never changes.

## The rules

| Rule | Counted in | What builds up | For |
| --- | --- | --- | --- |
| `AU.annual` | Hours | 4 weeks a year, by the ordinary hours worked: one for each 13. 5 weeks where the contract's `leaveProfile` is `AU.shiftworker` | All but casuals |
| `AU.personal` | Hours | 10 days of sick and carer's leave a year: one hour for each 26 | All but casuals |
| `AU.family-violence` | Days | 10 at once on the first day, and 10 in place of what is left on each anniversary of it | Everybody |
| `AU.long-service` | Hours | One for each 60, or for each 40 in South Australia and the Northern Territory | Everybody |

A contractor gets none of it, and neither does somebody whose contract has a `region` in another country. A type that counts in the other unit is refused (`au.leave-unit`).

Give `accrue` the hours that a casual worked. Long service leave builds up on them too.

Paid family and domestic violence leave is there from 1 August 2023, when the last employers came to owe it. Those with 15 employees or more owed it from 1 February 2023, so record an adjustment for what they gave before.

**A pay slip must not mention family and domestic violence leave.** Show it as ordinary hours or another payment for work, unless the employee asks for another kind of leave to be shown. Limit who may read its entries.

## Leave for an occasion

Compassionate leave, unpaid carer's leave, community service leave and jury duty don't build up. Their types have no rule and allow the balance to go below zero, so that taking is recorded and nothing is refused. Whoever approves it checks the limit: two days for each occasion of the first two.

Casuals have compassionate leave without pay, which is a type of its own here (`compassionate-unpaid`).

## Long service leave

It is the law of the state or territory that somebody works in, so each contract needs a `region` with its `subdivision`, such as `NSW`. Accruing is refused (`au.no-state`) for who has none.

| State | First taken after | Then | Owed to who leaves from |
| --- | --- | --- | --- |
| ACT | 7 years, 6.0667 weeks | Each year | 5 years, for some reasons |
| NSW | 10 years, 8.6667 weeks | Each 5 years | 5 years, for some reasons |
| NT | 10 years, 13 weeks | Each 5 years | 7 years, for some reasons |
| QLD | 10 years, 8.6667 weeks | At 15 years, and from then on as it builds up | 7 years, for some reasons |
| SA | 10 years, 13 weeks | Each year | 7 years, unless for misconduct or without notice |
| TAS | 10 years, 8.6667 weeks | Each 5 years | 7 years, for some reasons |
| VIC | 7 years, 6.0667 weeks | As it builds up | 7 years |
| WA | 10 years, 8.6667 weeks | Each 5 years | 7 years, unless for misconduct |

The ledger counts it from the first day, so that its balance can be provided for. That has three consequences:

- **A balance is not yet a right to take it.** Submitting a request checks the balance alone, so look at `LongServiceLeave.available` before you approve it, unless the employer agrees to give it early.
- **Who leaves too early loses it** on their last day, by the rule. Accrue up to that day before you work out their final pay.
- **Who leaves after that, but before the first date, may be owed it or not**, which depends on why they left. The rule isn't told that, so the balance stays. Ask `LongServiceLeave.owedOnLeaving`, and record a `forfeiture` of what isn't owed before you pay what is left.

```ts
import { Option } from "effect";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as LongServiceLeave from "@thomasfosterau/effect-biz/au/LongServiceLeave";

const service = {
  from: CalendarDate.CalendarDate.make("2018-07-01"),
  to: CalendarDate.CalendarDate.make("2026-12-31"),
  // Days of unpaid leave, which don't count.
  daysNotCounted: 28,
};

const owed = (leaving: LongServiceLeave.Leaving) =>
  Option.getOrThrow(Decimal.format(LongServiceLeave.owedOnLeaving("TAS", service, leaving), 4));

console.log(owed("resignation"), owed("redundancy")); // 0.0000 7.3001
```

Both answer in weeks, before what was taken. What a week is worth, where hours have changed, is for each Act: Victoria takes the greatest of three averages, South Australia the average of three years, and the Northern Territory the hours of each year, as the rule does. Where that isn't what the ledger's hours come to, record an adjustment before you pay.

They are for somebody under the state's general Act. An older federal award, an agreement, or a portable scheme such as the building industry's, can take its place.

## Public holidays

A public holiday in annual leave isn't taken from the balance. [A request for leave](../hr/leave.md) leaves them out, by [the calendar](README.md#public-holidays) of the state in the contract's `region`, once you provide `Australia.locale`.

The same goes for long service leave in Victoria, Western Australia, Tasmania and the ACT. In the Northern Territory a public holiday counts as long service leave, and a request leaves it out there too: record the day as taken yourself.

## What is not here

- Annual leave loading, which awards set, and superannuation: they are for payroll.
- Who counts as a shiftworker, or as family: a person decides.
- Limits on cashing leave out.

## Sources

Read on 2 January 2027; the address of each state's guide is beside its rules in `./au/LongServiceLeave`.

- The Fair Work Ombudsman on [annual leave](https://www.fairwork.gov.au/leave/annual-leave), [sick and carer's leave](https://www.fairwork.gov.au/leave/sick-and-carers-leave/paid-sick-and-carers-leave), [compassionate leave](https://www.fairwork.gov.au/leave/compassionate-and-bereavement-leave) and [family and domestic violence leave](https://www.fairwork.gov.au/leave/family-and-domestic-violence-leave).
- The [tax office](https://www.ato.gov.au/businesses-and-organisations/super-for-employers/paying-super-on-payday/what-payments-are-qualifying-earnings) on which leave superannuation is due on.
