# Australia

Australia's rules for a host that does business there. Core's modules know no country: they ask its [localisation ports](../core/localisation.md), and this is what answers for Australia. [GST, the activity statement and the accounts to start with](gst.md) are in a guide of their own, and so are [bank files](bank-files.md) and [leave](leave.md). Nothing uses it until you provide it.

| Module | What it has |
| --- | --- |
| `./au/Australia` | `layer`, the localisation ports for Australia alone, and `locale`, to list beside other countries' |
| `./au/Identifiers` | ABN, ACN, ARBN, tax file number, BSB and account number: checking and writing them |
| `./au/Addresses` | The states and territories, their postcodes, and the address as Australia Post asks for it |
| `./au/Holidays` | Public holidays by state and territory |
| `./au/GstCodes` | The [GST codes](gst.md#gst-codes), which lines get them, and where each is reported |
| `./au/ChartOfAccounts` | A [chart of accounts](gst.md#accounts) for a small business, and what each module posts to |
| `./au/Starter` | Creates both for a company |
| `./au/ActivityStatement` | The GST figures of an [activity statement](gst.md#the-activity-statement), from documents you give it |
| `./au/ActivityStatements` | The same, from the company's own invoices, credit notes and bills |
| `./au/DirectEntry` | The [file](bank-files.md) that banks take payments by (ABA) |
| `./au/InformationStatements` | The [statements](#statements-for-employees) that an employer must give its employees, and when |
| `./au/CarExpenses` | The tax office's [rate for a kilometre](#kilometres) driven for work |
| `./au/Leave` | The [leave rules](leave.md), and leave types to start with |
| `./au/LongServiceLeave` | [Long service leave](leave.md#long-service-leave) by state: what can be taken, and what is owed to who leaves |
| `./au/AbnLookup` | The port that asks the Australian Business Register who an ABN belongs to |

## Example

```ts
import { Effect, Result } from "effect";
import * as Identifier from "@thomasfosterau/effect-biz/Identifier";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Australia from "@thomasfosterau/effect-biz/au/Australia";
import * as Identifiers from "@thomasfosterau/effect-biz/au/Identifiers";

// List other countries' locales beside it, or use `Australia.layer` alone.
const layer = Localisation.layer([Australia.locale]);

const program = Effect.gen(function* () {
  const { parse } = yield* Identifier.IdentifierSchemes;
  const abn = Result.getOrThrow(
    parse(new Identifier.Identifier({ scheme: "AU.ABN", value: "51 824 753 556" })),
  );
  return [abn.value, Identifiers.format(abn.value)];
});

console.log(Effect.runSync(program.pipe(Effect.provide(layer)))); // ["51824753556", "51 824 753 556"]
```

## Identifiers

With the locale provided, every identifier that a party, a company or an employee is given is checked when it is written:

| Scheme            | What it is                        | Digits | Check                    |
| ----------------- | --------------------------------- | ------ | ------------------------ |
| `AU.ABN`          | Australian Business Number        | 11     | Weighted sum, modulus 89 |
| `AU.ACN`          | Australian Company Number         | 9      | Weighted sum, modulus 10 |
| `AU.ARBN`         | Australian Registered Body Number | 9      | As an ACN's              |
| `AU.TFN`          | Tax file number                   | 9      | Weighted sum, modulus 11 |
| `AU.BSB`          | A bank's branch                   | 6      | None                     |
| `AU.BANK-ACCOUNT` | An account at a BSB               | 2 to 9 | None                     |

Spaces and hyphens are dropped, and the digits alone are stored. `Identifiers.format` puts the spaces back.

A number that passes is well formed. It may still belong to nobody, or to somebody else: ask the register. Identifiers stored before you provided the locale are not checked again until they are next written.

**Keep tax file numbers out of parties and companies.** The law limits who may ask for one and what for, and a party's identifiers are plain values in the database that anyone who may read the party sees. An eight-digit number, which some organisations hold, is refused, and so are the codes that stand for no number in a report to the tax office, such as `111 111 111`.

## Addresses

An Australian address needs a locality, a state or territory (`NSW`) and a postcode, and the postcode must be one of the state's. Towns whose postcode is another state's, such as Jennings (`NSW 4383`), are let through. It isn't checked that the postcode is in use, or is the locality's.

Mail for the external territories is written with a state: Norfolk Island is `NSW 2899`, and Christmas Island `WA 6798`. Each also has an ISO country code of its own (`NF`, `CX`), and an address that uses one has no format here. Jervis Bay is `ACT 2540`.

The last line prints in capitals: `SYDNEY NSW 2000`.

## Public holidays

Each state's and territory's holidays are worked out from its Act, with the days moved or added when one is on a weekend, for 2027 on. An earlier year gets the same rules, which may not be those of its day. Without a state, you get only the holidays that all of them observe.

An evening, such as Christmas Eve from 7 pm in South Australia, is listed with its `hours`, and the day is still a working day.

Some holidays follow no rule. Those declared for one year are in the calendar if they were known when it was written: the extra Monday for Anzac Day 2027 in New South Wales, and Western Australia's Show Day on 25 September 2028, which is listed but not yet proclaimed. Add the others yourself:

```ts
import { Effect } from "effect";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as HolidayCalendar from "@thomasfosterau/effect-biz/HolidayCalendar";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Australia from "@thomasfosterau/effect-biz/au/Australia";
import * as Holidays from "@thomasfosterau/effect-biz/au/Holidays";

const show = CalendarDate.CalendarDate.make("2027-08-11");

// The later calendar takes the place of the locale's own.
const layer = Localisation.layer([
  Australia.locale,
  {
    holidayCalendars: [
      Holidays.calendarWith([{ date: show, name: "Royal Queensland Show", subdivision: "QLD" }]),
    ],
  },
]);

const program = HolidayCalendar.HolidayCalendars.use((calendars) =>
  calendars.isWorkingDay(show, { country: Holidays.calendar.country, subdivision: "QLD" }),
);

console.log(Effect.runSync(program.pipe(Effect.provide(layer)))); // false
```

You need to add:

- Victoria's Friday before the AFL Grand Final, once the AFL has set its date.
- A region's own day: show days in Queensland, the Northern Territory and Tasmania, Hobart's Regatta Day, and where a Victorian council has swapped Melbourne Cup Day for another.
- Western Australia's Show Day from 2029, and any day that a government declares later.

Easter Tuesday, which in Tasmania is mostly for the public service, is not in the calendar.

## Looking up an ABN

`AbnLookup` finds a registration by ABN or by ACN or ARBN, and searches by name. It says who holds the number, whether it is active, and since when they have been registered for GST. The package has no adapter: fill the port with one over [ABN Lookup's web services](https://abr.business.gov.au/Tools/WebServices), which are free but need a key. `AbnLookup.layer` answers from the registrations you give it, for tests.

A sole trader's registration has a person's name in it, so treat what comes back as personal data.

## Statements for employees

An employer gives each new employee the Fair Work Information Statement, and some of them another: casuals the Casual Employment Information Statement, and who has a fixed term the one for that. `InformationStatements.due` lists them with the day that each is due. Casuals get theirs again after 12 months, and from an employer of 15 people or more after 6 months, 12 months and each 12 after that.

To have somebody do it, put a task in an [onboarding checklist](../hr/README.md#checklists):

```ts
import type * as ChecklistTemplate from "@thomasfosterau/effect-biz/hr/ChecklistTemplate";
import * as InformationStatements from "@thomasfosterau/effect-biz/au/InformationStatements";

const { title, page } = InformationStatements.fairWork;

export const template: ChecklistTemplate.CreateInput = {
  kind: "onboarding",
  name: "Everybody who starts in Australia",
  tasks: [{ title: `Give the ${title}: ${page}`, role: "hr", dueAfter: 0, documents: [] }],
};

console.log(template.tasks.length); // 1
```

A template is for a department or a position, not for a kind of employment, so start the one for casuals by hand, and use `due` to remind you of the later days.

Link to the `page` and don't keep a copy: what counts is the version in place on the day you give it. The later days were checked against an employers' guide to section 125B and not the Act itself, which could not be read.

## Kilometres

`CarExpenses.rateOn` gives the rate per kilometre for somebody who drives their own car for work: 91 cents in the income year 2026-27, and 88 in the two before. It is `None` for a year whose rate is not known here, and doesn't fall back on an older one. It can be claimed for 5,000 kilometres of each car in a year (`MOST_KILOMETRES`). An award or your own policy may set another allowance.
