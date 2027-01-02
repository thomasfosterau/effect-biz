# Payroll

What a company pays its people by: pay calendars and the periods they come to, the items that pay is made up of, what each employee is paid in a period, the working out of a pay, and the rules of a country that say how it is all treated.

Pay runs and pay slips are not built yet: nothing here keeps a pay that was worked out, or pays it.

Every command and read is authorised by effect-auth's `Authorizer`: install `@thomasfosterau/effect-auth`, an optional peer of the package.

## Example

```ts
import { Effect } from "effect";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as PayCalendars from "@thomasfosterau/effect-biz/payroll/PayCalendars";
import * as PayItems from "@thomasfosterau/effect-biz/payroll/PayItems";

const day = (on: string) => CalendarDate.CalendarDate.make(on);

export const setUp = Effect.gen(function* () {
  const calendars = yield* PayCalendars.PayCalendars;
  const items = yield* PayItems.PayItems;
  yield* items.create({
    code: "OT150",
    name: "Overtime, time and a half",
    kind: "overtime",
    calculation: { _tag: "OrdinaryRate", times: Decimal.make("1.5") },
  });
  // The last day of each period is a Sunday, and it is paid on the Wednesday after.
  const { id } = yield* calendars.create({
    code: "FORTNIGHTLY",
    name: "Every second Wednesday",
    frequency: "fortnightly",
    startsOn: day("2026-07-06"),
    paymentOffset: 3,
  });
  const periods = yield* calendars.periods(id, { from: day("2026-12-25"), to: day("2026-12-25") });
  return periods.map(({ from, to, paidOn }) => `${from} to ${to}, paid on ${paidOn}`);
});

console.log(Effect.isEffect(setUp)); // true
```

It says nothing of who keeps them. The host provides that:

- **In your own database.** `@thomasfosterau/effect-biz-orm` stores them in Postgres, SQLite or Cloudflare D1. [Its guide](../orm/payroll.md) runs this same program.
- **Somewhere else.** Each service has a `make` that takes what a provider does ([Providers](../core/providers.md)).

## Pay calendars

A company has a calendar for each way that it pays people. Its `code` is what an [employment contract](../hr/README.md) names it by in `payCalendar`. It is unique in the company, whatever its case, and never changes.

- **`frequency`** is `weekly`, `fortnightly`, `four-weekly`, `monthly` or `quarterly`.
- **`startsOn`** is the first day of its first period, and every other period is counted from it. There are none before.
- **`paymentOffset`** is how many days after the last day of a period it is paid, or before it where negative.

The frequency and first day never change, as they say what every period was. To pay by other periods, make another calendar.

A monthly calendar that starts on the 31st has periods that start on the last day of a shorter month, and on the 31st again after that.

`PayCalendars.periods` lists the periods that any of some days are in, ten years of them at most. `PayCalendar.periodsBetween` and `PayCalendar.periodOn` do the same for a calendar that you have. A period's `paidOn` may be a weekend or a holiday: it is not moved.

## Pay items

An item is one of the things that pay is made up of. Its `kind` says what it is, and never changes:

| Kind | What it is |
| --- | --- |
| `ordinary-earnings`, `overtime`, `leave-payment`, `loading`, `allowance`, `bonus`, `termination-payment` | What is earned. Bonuses include commission, and loadings include penalty rates. |
| `reimbursement` | What is paid back to the employee. |
| `salary-sacrifice` | What they gave up of their pay for something else. |
| `deduction` | What is taken off. |
| `employer-contribution` | What the company pays on top, to somebody else. |

Its `calculation` says how much it comes to. No amount is negative, as the kind says whether it is paid or taken off:

| Calculation | How much |
| --- | --- |
| `Amount` | An amount each pay, or none here where each employee has their own. |
| `OrdinaryRate` | The employee's own hourly rate, `times` so much, for each hour. |
| `HourlyRate` | A rate for each hour, whoever works it, or none here where each employee has their own. |
| `Percentage` | A percentage of what is earned of some kinds in the same pay. |
| `Formula` | What a formula gives, by the name that the host or the country's rules know it by. |

- Money is in the company's own currency (`payroll.currency-of-company`).
- A percentage is only of kinds that come before the item's own, in the order of the table above (`payroll.percentage-of`). So a loading can be a percentage of ordinary earnings, and no item can be a percentage of itself, by way of others or not.

## What an employee is paid

A [contract](../hr/README.md) says what an employee is paid and on which calendar. `PaySetups` keeps the rest, in one setup for each employee:

- **`recurring`** is the items in each of their pays, such as an allowance, a salary sacrifice or union fees, each with its first day and perhaps its last. An `amount` of their own takes the place of the item's `Amount` or `HourlyRate`, and is needed where the item has none (`payroll.amount-needed`).
- **`split`** is the accounts that their net pay goes into: some amounts or percentages of it, and where the rest goes. Each is one of the employee's [payee accounts](../payables/README.md), by its id. Payables keeps the numbers, and payroll never sees them.
- **`fundMember`** is what the retirement fund knows them by. Their contract names the fund, in `retirementFund`.
- **`declaration`** is what they declared for their tax, as JSON in the form that the rules of the company's country read. `checkDeclaration` of those rules refuses one that is wrong.

`set` changes what it is given and leaves the rest. Its event names the fields that changed, and never what is in them.

```ts
import { Effect, Option } from "effect";
import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import type * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as Money from "@thomasfosterau/effect-biz/Money";
import type * as PayItem from "@thomasfosterau/effect-biz/payroll/PayItem";
import * as PaySetups from "@thomasfosterau/effect-biz/payroll/PaySetups";

// Gives somebody 15 dollars for their tools in each pay, and says what is in the first.
export const payForTools = Effect.fnUntraced(function* (
  employeeId: Employee.EmployeeId,
  payItemId: PayItem.PayItemId,
  from: CalendarDate.CalendarDate,
) {
  const setups = yield* PaySetups.PaySetups;
  const amount = Option.some(Money.make(Decimal.make("15"), Currency.make("AUD")));
  yield* setups.set(employeeId, { recurring: [{ payItemId, from, to: Option.none(), amount }] });

  return yield* setups.periodPay(employeeId, from);
});

console.log(typeof payForTools); // "function"
```

`periodPay` works out what is in an employee's pay for the period that a day is in, before anybody adds overtime or leave. It reads the contract and the setup as they are now and stores nothing, so a contract that is varied late is in the next answer:

- **`standard`** is what the contract comes to. A year's salary is paid in 52 weekly, 26 fortnightly, 13 four-weekly, 12 monthly or 4 quarterly parts. Pay by the hour gives the rate, and waits for the hours worked.
- **Where pay or hours changed in the period, there is a part for each**, with its share of the period: by the hours of the work pattern, or by Monday to Friday where the contract has none. The same goes for somebody who started or left in it.
- **`recurring`** is the items that last on the period's last day, each whole. An item that ended before that day is not in it.

It is refused where there is no contract on the day (`payroll.no-contract`), the contract names no calendar of the company (`payroll.no-pay-calendar`), or the calendar had not begun (`payroll.no-pay-period`).

Archiving changes nobody's pay. An archived item can't be given to anybody new, and goes on for those who have it: to stop it for somebody, give it a last day. An archived calendar still pays whoever's contract names it.

Whoever may read a setup (`pay-setup:read`) sees what the employee is paid.

## Working out a pay

`PayCalculation.payOf` goes from what is in a period's pay to what the employee gets. It is a pure function, which reads no clock and keeps nothing, so the same input gives the same answer however often it is asked. Here is a fortnight of a salary, with a day of leave and a union fee, in a country that withholds a fifth:

```ts
import { Array, BigDecimal, Option, Result } from "effect";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Country from "@thomasfosterau/effect-biz/Country";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as PayCalculation from "@thomasfosterau/effect-biz/payroll/PayCalculation";
import * as PayItem from "@thomasfosterau/effect-biz/payroll/PayItem";
import type * as PayrollRules from "@thomasfosterau/effect-biz/payroll/PayrollRules";
import type * as PaySetup from "@thomasfosterau/effect-biz/payroll/PaySetup";
import * as StandardPay from "@thomasfosterau/effect-biz/payroll/StandardPay";

const AUD = Currency.make("AUD");
const day = (on: string) => CalendarDate.CalendarDate.make(on);
const money = (amount: string) => Money.make(Decimal.make(amount), AUD);
const rounding = Money.halfEven(AUD);

const rules: PayrollRules.Rules = {
  country: Country.CountryCode.make("XK"),
  categories: [],
  treatmentOf: ({ kind }) =>
    Option.some({
      isTaxable: kind !== "deduction",
      isPensionable: false,
      reporting: Option.none(),
    }),
  financialYearOf: () => ({ from: day("2027-01-01"), to: day("2027-12-31") }),
  withhold: ({ taxable }) => {
    const amount = Money.round(Money.multiply(taxable, Decimal.make("0.2")), rounding);
    return Result.succeed([{ code: "tax", amount, explanation: "A fifth of what is taxed" }]);
  },
  contribute: () => Result.succeed([]),
};

const item = (
  last: string,
  code: string,
  kind: PayItem.Kind,
  calculation: PayItem.Calculation,
): PaySetup.SettledItem => ({
  payItemId: PayItem.PayItemId.make(`0190a6e4-1c2d-7abc-8def-00000000000${last}`),
  code,
  kind,
  category: Option.none(),
  calculation,
});
const byTheHour: PayItem.Calculation = { _tag: "OrdinaryRate", times: Decimal.one };

// `PaySetups.periodPay` gives this much.
const period = {
  number: 1,
  from: day("2027-01-04"),
  to: day("2027-01-17"),
  paidOn: day("2027-01-20"),
};
const frequency = "fortnightly";
const pay = {
  frequency,
  period,
  standard: StandardPay.standardPayOf(
    [
      {
        from: period.from,
        to: period.to,
        terms: {
          hours: { perWeek: Decimal.make("38"), pattern: Option.none() },
          pay: { per: "year", rate: money("78000"), award: Option.none() },
        },
      },
    ],
    { frequency, period, rounding },
  ),
  recurring: [
    item("1", "UNION", "deduction", { _tag: "Amount", amount: Option.some(money("12.30")) }),
  ],
} as const;

const slip = PayCalculation.payOf(
  {
    pay,
    salaryItem: item("2", "ORD", "ordinary-earnings", byTheHour),
    entries: [],
    leave: [
      {
        on: day("2027-01-08"),
        hours: Decimal.make("7.6"),
        item: Option.some(item("3", "LEAVE", "leave-payment", byTheHour)),
      },
    ],
    yearToDate: {
      taxable: money("0"),
      withheld: money("0"),
      pensionable: money("0"),
      contributed: money("0"),
    },
    declaration: Option.none(),
    currency: AUD,
    rounding,
  },
  rules,
);

const shown = Result.map(slip, ({ lines, net }) => [
  ...Array.map(lines, ({ code, amount }) => `${code} ${BigDecimal.format(amount.amount)}`),
  `net ${BigDecimal.format(net.amount)}`,
]);
console.log(Result.getOrElse(shown, () => []));
// ["ORD 2700", "LEAVE 300", "UNION 12.3", "net 2387.7"]
```

- **`entries`** are what is in this pay alone: hours of overtime, a bonus, or what is paid out to somebody who leaves. Each is at the rate of the contract on its day. Those who are paid by the hour get the ordinary hours entered here, and no others.
- **An hour of a salary** is the year's over 52 weeks of ordinary hours.
- **`leave`** is taken out of a salary and paid under its own item at the same worth, to the cent, or not paid. More leave than there are hours is refused (`payroll.too-much-leave`). What leave a pay builds up is not worked out here: [`LeaveLedger.accrue`](../hr/leave.md#building-up) records it, by each leave type's rule.
- **Items that recur by the hour** are paid for each ordinary hour of the pay, leave aside.
- **`formulas`** are the host's own, by the names that items use. A formula sees the lines of the kinds before its own.
- **`yearToDate`** is what the earlier pays of the financial year came to, and the answer has it with this pay added. Nothing keeps it for you yet.

Each line says how it came to its amount. Lines are rounded as the company rounds, totals are the sum of their lines, and tax is rounded as the country's rules say. More can't be taken off than there is (`payroll.more-than-earned`).

A raise that is back-dated is owed for pays that are done. Work each of them out again with the contract as it is now, and `PayCalculation.backPayOf` says what each item should have come to beyond what was paid. Put what is `owed` in the next pay's `entries`: its lines name the days they are for, in `earnedIn`, as some countries tax it in a way of its own. What was `overpaid` is for you to settle, and nothing takes it back by itself.

## The rules of a country

Nothing here knows how anything is taxed. `PayrollRules` is the port that says, and a host fills it with the rules of each country that it pays people in:

```ts
import { Effect, Option, Result } from "effect";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Country from "@thomasfosterau/effect-biz/Country";
import * as PayrollRules from "@thomasfosterau/effect-biz/payroll/PayrollRules";

const day = (on: string) => CalendarDate.CalendarDate.make(on);

const examplia: PayrollRules.Rules = {
  country: Country.CountryCode.make("XK"),
  categories: [{ kind: "allowance", code: "travel", name: "Travel" }],
  treatmentOf: ({ kind, category }) =>
    Option.some({
      isTaxable: !Option.contains(category, "travel"),
      isPensionable: kind === "ordinary-earnings",
      reporting: Option.none(),
    }),
  financialYearOf: (on) => ({
    from: day(`${CalendarDate.year(on)}-01-01`),
    to: day(`${CalendarDate.year(on)}-12-31`),
  }),
  withhold: () => Result.succeed([]), // a real one works out the tax
  contribute: () => Result.succeed([]),
};

const program = Effect.gen(function* () {
  const rules = yield* PayrollRules.PayrollRules.use((port) => port.of(examplia.country));
  return rules.treatmentOf({ kind: "overtime", category: Option.none() }, day("2026-07-03"));
});

const layer = PayrollRules.layer([examplia]);
console.log(Option.isSome(Effect.runSync(program.pipe(Effect.provide(layer))))); // true
```

- **`treatmentOf`** says whether an item is taxed, whether it counts towards retirement contributions, and what it is reported as, on the day that it is paid. `PayItems.treatment` asks it for the company's country.
- **`categories`** are what the country tells apart within a kind, such as an allowance for travel. An item names one in `category`, and no other is taken (`payroll.unknown-category`).
- **`financialYearOf`** is the year that what was paid is added up over.
- **`checkDeclaration`**, if there is one, says whether what an employee declared for their tax can be read.
- **`withhold`** and **`contribute`** give what is withheld from a pay and what the employer contributes, each with how it came to that. They are given the whole pay, with what of it is `taxable` and `pensionable` added up, and the financial year so far.

They are pure functions, so that the same pay comes to the same whenever it is worked out again. A rule that changes on a day goes by the day given, never by today.

A country without rules is refused (`payroll.no-rules`) rather than taken to have no tax. Calendars, and items without a category, can be kept before you have any.

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./payroll/PayCalendars`, `./payroll/PayItems`, `./payroll/PaySetups` | The services, their `actions`, and the `make` and `Implementation` of a provider. |
| `./payroll/PayCalendar`, `./payroll/PayItem`, `./payroll/PaySetup` | The entities, the commands' inputs, and the rules. |
| `./payroll/PayCalculation` | The working out of a pay, and of what is owed for an earlier one. |
| `./payroll/StandardPay` | What a contract comes to in a period, as `periodPay` works it out. |
| `./payroll/PayrollRules` | The port that a country's rules fill. |
| `./payroll/PayCalendarEvent`, `./payroll/PayItemEvent`, `./payroll/PaySetupEvent` | The events, and their `auditTrail` lists for `AuditTrail.subscriber`. |
| `./payroll/HttpApi`, `./payroll/Rpc` | The services over [JSON:API and RPC](../core/api.md). `./HttpApi` needs `@thomasfosterau/effect-jsonapi`, an optional peer. |
