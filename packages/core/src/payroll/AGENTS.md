# `@thomasfosterau/effect-biz/payroll`

Payroll: a company's pay calendars and the periods they come to, its pay items, what each employee is paid, and the rules of a country that say how it is all treated. Guide: [`docs/payroll/`](../../../../docs/payroll/).

## Boundary

The module is abstract services, and holds no state: the entities, the services that a provider implements, and the rules. `packages/orm/src/payroll/` is the provider that stores it, and nothing here may need it.

Imports only core's foundation (`packages/core/src/*.ts`), `hr` for employees and their contracts, `payables` for the ids of their bank accounts, and effect-auth, an optional peer of core that this module needs. `hr` knows nothing of payroll. What a country decides is behind `PayrollRules`: no country, tax or fund is named here.

## Invariants

- **`make` validates and authorises**, and checks an item against its company's currency and its country's categories. A provider does none of it. What it checks a change by (an item's company and kind) never changes.
- **Periods are worked out from the calendar's first day, never from the period before, and never stored.** So `frequency` and `startsOn` never change.
- **A percentage is only of kinds that come before the item's own in `PayItem.Kind`.** The order of those literals is what makes a cycle impossible, and the order in which a pay is worked out: never reorder them.
- **No amount is negative.** The kind says whether it is paid or taken off.
- **What a contract comes to is worked out from its segments and never stored** (`StandardPay`), so a late variation needs nothing to be corrected. It is divided once, and rounded last.
- **A pay is a pure function of its input** (`PayCalculation`): no clock, no service, and every line rounded once. Totals are sums of rounded lines, so a pay slip always adds up.
- **Leave never changes what a salary comes to**: what its hours take out of the salary is what they are paid, by cumulative rounding.
- **Back pay is a new entry in a later pay**, with the days it is for. A pay that was made is never changed.
- **A pay setup holds no bank number and no copy of the contract**: an account is named by its id, and its numbers are payables' alone.
- **Archiving never changes anybody's pay.** A setup that has an archived item goes on with it, though none may newly take it, and an archived calendar still pays whoever's contract names it.
- **A recurring item is in a period whole or not at all**, by the period's last day.
- **How an item is treated is asked for, by the day it is paid, and never stored with it.**
- **`PayrollRules.Rules` are pure**, and go by the days they are given, never by today. A country without rules is refused, never taken to withhold nothing.
- **Both surfaces call `internal/api.ts`**, and a service's new method goes on each, under one name (`payroll.pay-calendar.create`).
- **An event carries ids**, never a name, an amount or personal data.

## Terms

- **Pay calendar**: how often some of a company's employees are paid, under a code that their contracts name it by.
- **Pay period**: the days that one pay covers, and the day it is paid.
- **Pay item**: one of the things that pay is made up of.
- **Category**: what a country tells apart within a kind of item.
- **Treatment**: whether an item is taxed, whether it is pensionable, and what it is reported as.
- **Pensionable**: counted in the earnings that retirement contributions are worked out from.
- **Charge**: something that the rules withhold from a pay, or have the employer contribute.
- **Pay setup**: what payroll keeps of one employee, beyond their contract.
- **Recurring item**: a pay item that is in each of an employee's pays for as long as it lasts.
- **Declaration**: what an employee told the company for their tax, in the form that the country's rules read.
- **Split**: the accounts that a net pay goes into.
- **Standard pay**: what the contract alone comes to in a period, before anything else is added or taken off.
