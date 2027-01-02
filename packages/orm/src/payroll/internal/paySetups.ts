/** What `PaySetups` does, over its table, the employees and their accounts. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Company from "@thomasfosterau/effect-biz/Company";
import type * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as Employees from "@thomasfosterau/effect-biz/hr/Employees";
import * as EmploymentContracts from "@thomasfosterau/effect-biz/hr/EmploymentContracts";
import type * as PayeeAccount from "@thomasfosterau/effect-biz/payables/PayeeAccount";
import * as PayeeAccounts from "@thomasfosterau/effect-biz/payables/PayeeAccounts";
import * as PayCalendar from "@thomasfosterau/effect-biz/payroll/PayCalendar";
import type * as PayItem from "@thomasfosterau/effect-biz/payroll/PayItem";
import * as PayrollRules from "@thomasfosterau/effect-biz/payroll/PayrollRules";
import * as PaySetup from "@thomasfosterau/effect-biz/payroll/PaySetup";
import * as PaySetupEvent from "@thomasfosterau/effect-biz/payroll/PaySetupEvent";
import type * as PaySetups from "@thomasfosterau/effect-biz/payroll/PaySetups";
import * as StandardPay from "@thomasfosterau/effect-biz/payroll/StandardPay";
import {
  documents,
  everyPage,
  happened,
  type lifecycleTools,
  refuseIf,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import type * as Repository from "@thomasfosterau/effect-biz/Repository";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as String from "effect/String";
import { asSystem } from "../../internal/asSystem.js";
import { keptById } from "../../internal/kept.js";
import { payrollLookUp } from "./lookUp.js";

const violation = (code: string, reason: string) =>
  new BizError.BusinessRuleViolation({ code: `payroll.${code}`, reason, details: Option.none() });

const blank = {
  recurring: [],
  split: Option.none(),
  fundMember: Option.none(),
  declaration: Option.none(),
};

/** What an employee is paid by, for a setup's checks. */
interface Employed {
  readonly employee: Employee.Employee;
  readonly company: Company.Company;
}

/** What `PaySetups` calls. */
export const setupsOver = Effect.fnUntraced(function* ({
  tools,
  calendars,
  items,
  setups,
}: {
  readonly tools: Effect.Success<typeof lifecycleTools>;
  readonly calendars: Repository.Port<PayCalendar.PayCalendar, PayCalendar.PayCalendarId>;
  readonly items: Repository.Port<PayItem.PayItem, PayItem.PayItemId>;
  readonly setups: Repository.Port<PaySetup.PaySetup, Employee.EmployeeId>;
}) {
  const companies = yield* Company.CompanyRepository;
  const payrollRules = yield* PayrollRules.PayrollRules;
  const employees = yield* Employees.Employees;
  const contracts = yield* EmploymentContracts.EmploymentContracts;
  const accounts = yield* PayeeAccounts.PayeeAccounts;
  const kept = keptById(PaySetup.ENTITY, setups);
  const store = documents(PaySetup.ENTITY, kept, tools.recorder);

  const employeeOf = (id: Employee.EmployeeId) =>
    employees.get(id).pipe(asSystem(payrollLookUp.name, "Employees"));

  const employed = Effect.fnUntraced(function* (id: Employee.EmployeeId) {
    const employee = yield* employeeOf(id);

    return { employee, company: yield* companies.get(employee.companyId) };
  });

  /** Refuses an item that is not the company's, is archived and new to the setup, or can't have the amount. */
  const checkRecurring = Effect.fnUntraced(function* (
    { company }: Employed,
    next: ReadonlyArray<PaySetup.Recurring>,
    before: ReadonlyArray<PaySetup.Recurring>,
  ) {
    const found = yield* items.getMany(Array.dedupe(Array.map(next, (each) => each.payItemId)));
    yield* Effect.forEach(
      next,
      Effect.fnUntraced(function* ({ payItemId, amount }, index) {
        const item = yield* Effect.fromOption(
          Array.findFirst(
            found,
            (each) =>
              each.id === payItemId &&
              each.companyId === company.id &&
              (!Audit.isArchived(each) ||
                Array.some(before, (already) => already.payItemId === payItemId)),
          ),
          () =>
            BizError.invalid(
              ["recurring", `${index}`, "payItemId"],
              "Not an active pay item of the company",
            ),
        );
        yield* Effect.fromResult(PaySetup.calculationFor(item, amount, company.baseCurrency));
      }),
      { concurrency: 1, discard: true },
    );
  });

  /** Refuses an account that the company does not pay the employee into, or that is retired and new to the setup. */
  const checkSplit = (
    { employee }: Employed,
    next: PaySetup.Split,
    before: Option.Option<PaySetup.Split>,
  ) => {
    const already = Option.match(before, { onNone: () => [], onSome: PaySetup.accountsOf });
    const refused = BizError.invalid(["split"], "Not an account that the employee is paid into");
    const isTheirs = (account: PayeeAccount.PayeeAccount) =>
      account.companyId === employee.companyId &&
      account.payeeId === employee.partyId &&
      (account.status !== "retired" || Array.contains(already, account.id));
    return Effect.forEach(
      PaySetup.accountsOf(next),
      (id) =>
        accounts.get(id).pipe(
          asSystem(payrollLookUp.name, "PayeeAccounts"),
          Effect.catchTag("NotFound", () => Effect.fail(refused)),
          Effect.flatMap((account) => refuseIf(!isTheirs(account), () => refused)),
        ),
      { concurrency: 1, discard: true },
    );
  };

  const checkDeclaration = Effect.fnUntraced(function* (
    { company }: Employed,
    declaration: NonNullable<PaySetup.SetInput["declaration"]>,
  ) {
    if (Option.isNone(declaration)) return;
    const { checkDeclaration: check } = yield* payrollRules.of(company.country);
    if (check !== undefined) yield* Effect.fromResult(check(declaration.value));
  });

  /** A company's calendar by the code that a contract names, whatever its case. An archived one still pays those who are on it. */
  const calendarOf = (companyId: Tenancy.CompanyId, code: Option.Option<string>) =>
    Effect.flatMap(
      everyPage((request) => calendars.find({ eq: { companyId }, archived: "include" }, request)),
      (all) =>
        Effect.fromOption(
          Option.flatMap(code, (named) =>
            Array.findFirst(
              all,
              (each) => String.toLowerCase(each.code) === String.toLowerCase(named),
            ),
          ),
          () => violation("no-pay-calendar", "The contract names no pay calendar of the company"),
        ),
    );

  const implementation: PaySetups.Implementation = {
    get: (id) => Effect.andThen(employeeOf(id), kept.of(id)),
    set: (id, input, version) =>
      UnitOfWork.within(
        tools.unitOfWork,
        Effect.gen(function* () {
          const who = yield* employed(id);
          const stored = yield* kept.of(id);
          const actual = Option.match(stored, {
            onNone: () => 0,
            onSome: ({ audit }) => audit.version,
          });
          yield* refuseIf(
            version !== undefined && version !== actual,
            () =>
              new BizError.ConcurrencyConflict({
                entity: PaySetup.ENTITY,
                id,
                expected: version ?? 0,
                actual,
              }),
          );
          const before: Pick<PaySetup.PaySetup, PaySetupEvent.ChangedField> = Option.getOrElse(
            stored,
            () => blank,
          );
          if (input.recurring !== undefined) {
            yield* checkRecurring(who, input.recurring, before.recurring);
          }
          if (input.split !== undefined && Option.isSome(input.split)) {
            yield* checkSplit(who, input.split.value, before.split);
          }
          if (input.declaration !== undefined) yield* checkDeclaration(who, input.declaration);
          const next = new PaySetup.PaySetup({
            id,
            companyId: who.employee.companyId,
            recurring: input.recurring ?? before.recurring,
            split: input.split ?? before.split,
            fundMember: input.fundMember ?? before.fundMember,
            declaration: input.declaration ?? before.declaration,
            audit: yield* Option.match(stored, {
              onNone: () => Audit.created,
              onSome: ({ audit }) => Effect.succeed(audit),
            }),
          });
          const changed = Array.filter(
            PaySetupEvent.ChangedField.literals,
            (field) => !Equal.equals(before[field], next[field]),
          );
          if (Option.isSome(stored) && Array.isReadonlyArrayEmpty(changed)) return stored.value;
          const decided = {
            next,
            events: [happened(PaySetupEvent.Updated, { employeeId: id, changed })],
          };

          return yield* Option.match(stored, {
            onNone: () => store.insert(decided),
            onSome: (current) => store.save(current, decided),
          });
        }),
      ),
    periodPay: Effect.fnUntraced(function* (
      id: Employee.EmployeeId,
      day: CalendarDate.CalendarDate,
    ) {
      const { company } = yield* employed(id);
      const between = (days: { readonly from: typeof day; readonly to: typeof day }) =>
        contracts
          .between({ employeeIds: [id], days })
          .pipe(asSystem(payrollLookUp.name, "EmploymentContracts"));
      const { terms } = yield* Effect.fromOption(
        Array.head(yield* between({ from: day, to: day })),
        () => violation("no-contract", "The employee has no contract on that day"),
      );
      const calendar = yield* calendarOf(company.id, terms.payCalendar);
      const period = yield* Effect.fromOption(PayCalendar.periodOn(calendar, day), () =>
        violation("no-pay-period", "The day is before the first period of the pay calendar"),
      );
      // Days on which they were on another calendar are in a pay of that one.
      const segments = Array.filter(yield* between(period), (segment) =>
        Option.exists(
          segment.terms.payCalendar,
          (code) => String.toLowerCase(code) === String.toLowerCase(calendar.code),
        ),
      );
      const recurring = PaySetup.recurringOn(
        Option.getOrElse(yield* kept.of(id), () => blank),
        period,
      );
      const found = yield* items.getMany(Array.map(recurring, ({ payItemId }) => payItemId));

      return {
        employeeId: id,
        payCalendarId: calendar.id,
        frequency: calendar.frequency,
        period,
        standard: StandardPay.standardPayOf(segments, {
          frequency: calendar.frequency,
          period,
          rounding: company.rounding,
        }),
        recurring: yield* Effect.forEach(
          Array.flatMap(recurring, ({ payItemId, amount }) =>
            Array.map(
              Array.filter(found, (each) => each.id === payItemId),
              (item) => ({ item, amount }),
            ),
          ),
          ({ item, amount }) =>
            Effect.map(
              Effect.fromResult(PaySetup.calculationFor(item, amount, company.baseCurrency)),
              (calculation) => ({
                payItemId: item.id,
                code: item.code,
                kind: item.kind,
                category: item.category,
                calculation,
              }),
            ),
          { concurrency: 1 },
        ),
      };
    }),
  };

  return implementation;
});
