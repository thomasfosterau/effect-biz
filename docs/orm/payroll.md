# Payroll, in your database

`@thomasfosterau/effect-biz-orm/payroll/Payroll` is a provider of [payroll](../payroll/README.md): it keeps pay calendars, pay items and employees' pay setups in Postgres, SQLite or Cloudflare D1.

Install `@thomasfosterau/effect-auth` too, an optional peer of the package.

## Example

`Payroll.layer` provides its services, over the tables that `Payroll.module` makes. It needs the host's companies, for their currency and country, `PayrollRules`, and the services of [HR](hr.md) and [payables](payables.md), for employees, their contracts and their accounts. `setUp` is the module's own example, which knows nothing of either:

```ts
import { Effect, Layer, Option } from "effect";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as BankFiles from "@thomasfosterau/effect-biz/payables/BankFiles";
import * as PayCalendars from "@thomasfosterau/effect-biz/payroll/PayCalendars";
import * as PayItems from "@thomasfosterau/effect-biz/payroll/PayItems";
import * as PayrollRules from "@thomasfosterau/effect-biz/payroll/PayrollRules";
import * as Rounding from "@thomasfosterau/effect-biz/Rounding";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as OrgChart from "@thomasfosterau/effect-biz/workflow/OrgChart";
import * as Hr from "@thomasfosterau/effect-biz-orm/hr/Hr";
import * as PartyDirectory from "@thomasfosterau/effect-biz-orm/party/PartyDirectory";
import * as Payables from "@thomasfosterau/effect-biz-orm/payables/Payables";
import * as Workflow from "@thomasfosterau/effect-biz-orm/workflow/Workflow";
import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
import * as SqlCompanies from "@thomasfosterau/effect-biz-orm/sql/SqlCompanies";
import * as SqlNumberSequences from "@thomasfosterau/effect-biz-orm/sql/SqlNumberSequences";
import * as SqlOutbox from "@thomasfosterau/effect-biz-orm/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";
import * as Payroll from "@thomasfosterau/effect-biz-orm/payroll/Payroll";

const day = (on: string) => CalendarDate.CalendarDate.make(on);

const setUp = Effect.gen(function* () {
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

// Whom it pays, on which terms, and into which accounts.
const others = Layer.merge(
  Hr.layer,
  Payables.layer.pipe(
    Layer.provide([Workflow.layer, BankFiles.layerNone, ExchangeRate.layer([])]),
    Layer.provide(OrgChart.layerEmpty),
  ),
).pipe(Layer.provide(PartyDirectory.layer));

const layer = Payroll.layer.pipe(
  Layer.provide([
    others,
    PayrollRules.layer([]), // the rules of each country that you pay people in
  ]),
  Layer.provide([
    Extension.layerEmpty,
    EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer())),
    Authorization.layerPermissive, // allows everything: give your own policies instead
  ]),
  Layer.provideMerge(SqlNumberSequences.layer.pipe(Layer.provideMerge(SqlCompanies.layer))),
  Layer.provideMerge(SqlUnitOfWork.layer()),
  Layer.provideMerge(Testing.layerSqlite), // your own database instead
  Layer.provideMerge(Layer.merge(Id.layer, Localisation.layerDefault)),
);

const program = Effect.gen(function* () {
  yield* Migrator.run([Foundation.module, Payroll.module]);
  const { id } = yield* Company.create({
    legalName: "Example Pty Ltd",
    tradingName: Option.none(),
    registrations: [],
    baseCurrency: Currency.make("AUD"),
    country: Company.CountryCode.make("AU"),
    locale: "en-AU",
    timeZone: "Australia/Sydney",
    fiscalYearStart: new Company.FiscalYearStart({ month: 7, day: 1 }),
    rounding: new Rounding.RoundingPolicy({ mode: "half-even", scale: 2 }),
  });
  return yield* setUp.pipe(Tenancy.withCompany(id));
});

Effect.runPromise(
  program.pipe(
    Effect.provide(layer),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Authorization.withActor(),
    Auth.System.provide("example"),
  ),
).then(console.log); // ["2026-12-21 to 2027-01-03, paid on 2027-01-06"]
```

Run the migrations with those of the host's other modules, before anything uses the services ([Migrations](../sql/migrations.md)). It reads employees, contracts and accounts through their services, [as a system principal](reading-others.md): allow `payroll.look-up` what `Payroll.lookUp` lists.

## How it is kept

- **One row for each** calendar and item, in `effect_biz_payroll_pay_calendars` and `effect_biz_payroll_pay_items`. An item's calculation is JSON, its amounts as decimal strings.
- **One row for each employee's pay setup**, in `effect_biz_payroll_pay_setups`, under the employee's id. What recurs, the split and the declaration are JSON. They are kept as they are: the package encrypts nothing, so use a database that is encrypted at rest. No bank number is in them.
- **What a contract comes to is not stored**, nor what is in a period's pay.
- **No period is stored.** Each is worked out when it is asked for.
- **Codes** are unique within a company, whatever their case, and archived records keep theirs.
