import { layer } from "@effect/vitest";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Country from "@thomasfosterau/effect-biz/Country";
import type * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as EmploymentContracts from "@thomasfosterau/effect-biz/hr/EmploymentContracts";
import * as PayeeAccount from "@thomasfosterau/effect-biz/payables/PayeeAccount";
import * as PayeeAccounts from "@thomasfosterau/effect-biz/payables/PayeeAccounts";
import * as PayCalendars from "@thomasfosterau/effect-biz/payroll/PayCalendars";
import * as PayItems from "@thomasfosterau/effect-biz/payroll/PayItems";
import * as PayrollRules from "@thomasfosterau/effect-biz/payroll/PayrollRules";
import * as PaySetupEvent from "@thomasfosterau/effect-biz/payroll/PaySetupEvent";
import type * as PaySetup from "@thomasfosterau/effect-biz/payroll/PaySetup";
import * as PaySetups from "@thomasfosterau/effect-biz/payroll/PaySetups";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import { AUD, money, percent } from "../../../core/tests/catalogue/fixtures.ts";
import { rules } from "../../../core/tests/payroll/fixtures.ts";
import * as Payroll from "../../src/payroll/Payroll.ts";
import * as Foundation from "../../src/sql/Foundation.ts";
import * as Migrator from "../../src/sql/Migrator.ts";
import type { Database, On } from "../databases.ts";
import * as Hr from "../hr/fixtures.ts";
import { refusalOf, takeEvents } from "../sales/fixtures.ts";

const { day, hire, hourly, inCompany, weekly } = Hr;
const some = Option.some;

/** The accounts that the stand-in for payables knows. */
class Accounts extends Context.Service<
  Accounts,
  Ref.Ref<HashMap.HashMap<PayeeAccount.PayeeAccountId, PayeeAccount.PayeeAccount>>
>()("test/Accounts") {}

const payables = Layer.effect(
  PayeeAccounts.PayeeAccounts,
  Effect.map(Accounts, (held) =>
    PayeeAccounts.PayeeAccounts.of({
      get: (id: PayeeAccount.PayeeAccountId) =>
        Effect.flatMap(Ref.get(held), (all) =>
          Effect.fromOption(
            HashMap.get(all, id),
            () => new BizError.NotFound({ entity: PayeeAccount.ENTITY, id }),
          ),
        ),
      add: () => Effect.die("not asked"),
      find: () => Effect.die("not asked"),
      verify: () => Effect.die("not asked"),
      retire: () => Effect.die("not asked"),
      reveal: () => Effect.die("not asked"),
    }),
  ),
).pipe(
  Layer.provideMerge(
    Layer.effect(
      Accounts,
      Ref.make(HashMap.empty<PayeeAccount.PayeeAccountId, PayeeAccount.PayeeAccount>()),
    ),
  ),
);

/** The rules of the tests' country, for the companies of this suite, which take a declaration in words alone. */
const declared: PayrollRules.Rules = {
  ...rules,
  country: Country.CountryCode.make("AU"),
  checkDeclaration: (declaration) =>
    Schema.is(Schema.String)(declaration)
      ? Result.succeed(undefined)
      : Result.fail(
          new BizError.BusinessRuleViolation({
            code: "payroll.declaration",
            reason: "It takes words",
            details: Option.none(),
          }),
        ),
};

const servicesOn = <E>(database: Layer.Layer<Database, E>) =>
  Payroll.layer.pipe(
    Layer.provideMerge(Layer.merge(payables, PayrollRules.layer([declared]))),
    Layer.provide(
      Layer.effectDiscard(Effect.orDie(Migrator.run([Foundation.module, Payroll.module]))),
    ),
    Layer.provideMerge(Hr.servicesOn(database)),
  );

type Needs = Hr.Needs | Layer.Success<ReturnType<typeof servicesOn>>;

/** Gives the stand-in for payables an account of an employee. */
const account = Effect.fnUntraced(function* (
  { partyId }: Pick<Employee.Employee, "partyId">,
  last: string,
  status: PayeeAccount.PayeeAccount["status"] = "verified",
) {
  const id = PayeeAccount.PayeeAccountId.make(`0190a6e4-1c2d-7abc-8def-0000000000${last}`);
  const at = DateTime.makeUnsafe(0);
  const kept = new PayeeAccount.PayeeAccount({
    id,
    companyId: yield* Tenancy.currentCompany,
    payeeId: partyId,
    currency: AUD,
    scheme: "TEST",
    ending: "9012",
    status,
    verified: Option.none(),
    retired: Option.none(),
    audit: new Audit.AuditFields({
      createdAt: at,
      createdBy: "test",
      updatedAt: at,
      updatedBy: "test",
      version: 1,
      archivedAt: Option.none(),
    }),
  });
  yield* Effect.flatMap(Accounts, Ref.update(HashMap.set(id, kept)));

  return id;
});

const fortnightly = PayCalendars.PayCalendars.use((calendars) =>
  calendars.create({
    code: "Fortnightly",
    name: "Every second week",
    frequency: "fortnightly",
    startsOn: day("1970-01-05"),
  }),
);

const allowance = (code: string, amount?: string) =>
  PayItems.PayItems.use((items) =>
    items.create({
      code,
      name: code,
      kind: "allowance",
      category: "tools",
      calculation: {
        _tag: "Amount",
        amount: Option.map(Option.fromUndefinedOr(amount), (value) => money(value)),
      },
    }),
  );

const always = (
  { id: payItemId }: { readonly id: PaySetup.Recurring["payItemId"] },
  amount?: string,
): PaySetup.Recurring => ({
  payItemId,
  from: day("1970-01-01"),
  to: Option.none(),
  amount: Option.map(Option.fromUndefinedOr(amount), (value) => money(value)),
});

/** Every rule of stored pay setups, over stored employees and contracts, on one database. */
export const paySetupSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesOn(database), { buildPerTest: true })(`pay setups, ${name}`, (it) => {
    const test = <Refusal>(label: string, run: () => Effect.Effect<void, Refusal, Needs>) =>
      it.effect(label, (ctx) => Effect.andThen(guard(ctx), inCompany(Effect.suspend(run))));

    test("keeps what is set, and what was left out as it was", () =>
      Effect.gen(function* () {
        const setups = yield* PaySetups.PaySetups;
        const ana = yield* hire("ana");
        expect(yield* setups.get(ana.id)).toEqual(Option.none());
        const tools = yield* allowance("TOOLS", "12.50");
        const split = some({
          shares: [
            {
              accountId: yield* account(ana, "d1"),
              part: { _tag: "Percentage" as const, percentage: percent("12.5") },
            },
            {
              accountId: yield* account(ana, "d2"),
              part: { _tag: "Amount" as const, amount: money("100.05") },
            },
          ],
          restTo: yield* account(ana, "d3"),
        });
        const first = yield* setups.set(ana.id, { recurring: [always(tools, "15")], split }, 0);
        yield* setups.set(
          ana.id,
          { declaration: some("resident"), fundMember: some("M-1") },
          first.audit.version,
        );
        // The same again changes nothing, so it is no new version and no event.
        const last = yield* setups.set(ana.id, { split });
        const kept = yield* Effect.fromOption(yield* setups.get(ana.id));
        expect(kept).toEqual(last);
        expect(kept.split).toEqual(split);
        expect(kept.recurring).toEqual([always(tools, "15")]);
        expect([kept.declaration, kept.fundMember]).toEqual([some("resident"), some("M-1")]);
        expect(
          Array.map(
            yield* takeEvents({ Updated: PaySetupEvent.Updated }),
            ({ payload }) => payload,
          ),
        ).toEqual([
          { employeeId: ana.id, changed: ["recurring", "split"] },
          { employeeId: ana.id, changed: ["fundMember", "declaration"] },
        ]);
        expect(yield* refusalOf(setups.set(ana.id, { split: Option.none() }, 1))).toBe(
          "ConcurrencyConflict",
        );
      }));

    test("refuses items and accounts that are not theirs, and what their country's rules refuse", () =>
      Effect.gen(function* () {
        const setups = yield* PaySetups.PaySetups;
        const ana = yield* hire("ana");
        const kim = yield* hire("kim");
        const elsewhere = Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0000000000c2");
        // Another company's.
        const foreign = yield* inCompany(allowance("FOREIGN", "1"));
        const open = yield* allowance("OPEN");
        const into = (restTo: PayeeAccount.PayeeAccountId) =>
          setups.set(ana.id, { split: some({ shares: [], restTo }) });
        const refusals = yield* Effect.forEach(
          [
            setups.set(ana.id, { recurring: [always(open)] }),
            setups.set(ana.id, { recurring: [always(foreign)] }),
            into(yield* account(kim, "d1")),
            into(yield* account(ana, "d2", "retired")),
            into(yield* account(ana, "d4").pipe(Tenancy.withCompany(elsewhere))),
            into(PayeeAccount.PayeeAccountId.make("0190a6e4-1c2d-7abc-8def-0000000000d9")),
            setups.set(ana.id, { declaration: some(1) }),
          ],
          (call) => refusalOf(call),
          { concurrency: 1 },
        );
        expect(refusals).toEqual([
          "payroll.amount-needed",
          "ValidationError",
          "ValidationError",
          "ValidationError",
          "ValidationError",
          "ValidationError",
          "payroll.declaration",
        ]);
        expect(yield* setups.get(ana.id)).toEqual(Option.none());
      }));

    test("goes on with an archived item and a retired account that it had already", () =>
      Effect.gen(function* () {
        const setups = yield* PaySetups.PaySetups;
        const items = yield* PayItems.PayItems;
        const ana = yield* hire("ana");
        const kim = yield* hire("kim");
        const tools = yield* allowance("TOOLS", "12.50");
        const restTo = yield* account(ana, "d1");
        const split = some({ shares: [], restTo });
        yield* setups.set(ana.id, { recurring: [always(tools)], split });
        yield* items.archive(tools.id);
        yield* account(ana, "d1", "retired");
        const more = some({
          shares: [
            {
              accountId: yield* account(ana, "d2"),
              part: { _tag: "Amount" as const, amount: money("10") },
            },
          ],
          restTo,
        });
        const kept = yield* setups.set(ana.id, {
          recurring: [always(tools, "20")],
          split: more,
        });
        expect(kept.split).toEqual(more);
        expect(yield* refusalOf(setups.set(kim.id, { recurring: [always(tools)] }))).toBe(
          "ValidationError",
        );
      }));

    test("works out a period from the contract and the setup, in two parts where a variation began in it", () =>
      Effect.gen(function* () {
        const setups = yield* PaySetups.PaySetups;
        const contracts = yield* EmploymentContracts.EmploymentContracts;
        const calendar = yield* fortnightly;
        const ana = yield* hire("ana");
        const { id } = yield* contracts.start({
          employeeId: ana.id,
          startsOn: day("1970-01-05"),
          terms: {
            employmentType: "full-time",
            hours: weekly("38"),
            pay: hourly("30"),
            payCalendar: some("FORTNIGHTLY"),
          },
        });
        yield* contracts.vary(id, {
          effectiveFrom: day("1970-01-12"),
          changes: { pay: hourly("32") },
        });
        const tools = yield* allowance("TOOLS", "12.50");
        yield* setups.set(ana.id, { recurring: [always(tools, "15")] });
        // An archived calendar still pays those who are on it.
        yield* PayCalendars.PayCalendars.use((calendars) => calendars.archive(calendar.id));
        const pay = yield* setups.periodPay(ana.id, day("1970-01-14"));
        expect(pay.period).toEqual({
          number: 1,
          from: "1970-01-05",
          to: "1970-01-18",
          paidOn: "1970-01-18",
        });
        expect(Array.map(pay.standard, ({ from, to }) => `${from} to ${to}`)).toEqual([
          "1970-01-05 to 1970-01-11",
          "1970-01-12 to 1970-01-18",
        ]);
        expect(pay.recurring).toEqual([
          {
            payItemId: tools.id,
            code: "TOOLS",
            kind: "allowance",
            category: some("tools"),
            calculation: { _tag: "Amount", amount: some(money("15")) },
          },
        ]);
      }));

    test("says why there is no period to work out", () =>
      Effect.gen(function* () {
        const setups = yield* PaySetups.PaySetups;
        const ana = yield* hire("ana");
        const on = (date: string) => refusalOf(setups.periodPay(ana.id, day(date)));
        expect(yield* on("1970-01-01")).toBe("payroll.no-contract");
        const { id } = yield* Hr.startContract(ana.id, "1970-01-01");
        expect(yield* on("1970-01-01")).toBe("payroll.no-pay-calendar");
        yield* fortnightly;
        yield* EmploymentContracts.EmploymentContracts.use((contracts) =>
          contracts.vary(id, {
            effectiveFrom: day("1970-01-01"),
            changes: { payCalendar: some("fortnightly") },
          }),
        );
        expect(yield* on("1970-01-01")).toBe("payroll.no-pay-period");
      }));

    test("loses nothing that is set at the same time", () =>
      Effect.gen(function* () {
        const setups = yield* PaySetups.PaySetups;
        const ana = yield* hire("ana");
        const tools = yield* allowance("TOOLS", "12.50");
        yield* Effect.all(
          [
            setups.set(ana.id, { recurring: [always(tools)] }),
            setups.set(ana.id, { declaration: some("resident") }),
          ],
          { concurrency: "unbounded" },
        ).pipe(TestClock.withLive);
        const kept = yield* Effect.fromOption(yield* setups.get(ana.id));
        expect([kept.recurring.length, kept.declaration]).toEqual([1, some("resident")]);
      }));
  });
