import { HrStores } from "../../src/hr/internal/stores.ts";
import * as Deferred from "effect/Deferred";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as PersonalRecord from "@thomasfosterau/effect-biz/hr/PersonalRecord";
import { layer } from "@effect/vitest";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Departments from "@thomasfosterau/effect-biz/hr/Departments";
import * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as EmployeeEvent from "@thomasfosterau/effect-biz/hr/EmployeeEvent";
import * as Employees from "@thomasfosterau/effect-biz/hr/Employees";
import * as PersonalRecordEvent from "@thomasfosterau/effect-biz/hr/PersonalRecordEvent";
import * as PersonalRecords from "@thomasfosterau/effect-biz/hr/PersonalRecords";
import * as Positions from "@thomasfosterau/effect-biz/hr/Positions";
import * as TaxNumberEvent from "@thomasfosterau/effect-biz/hr/TaxNumberEvent";
import * as TaxNumbers from "@thomasfosterau/effect-biz/hr/TaxNumbers";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Logger from "effect/Logger";
import * as MutableRef from "effect/MutableRef";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as References from "effect/References";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import { handleAll, inCompanyWith, refusalOf, takeEvents } from "../sales/fixtures.ts";
import * as HrSubscriber from "../../src/hr/HrSubscriber.ts";
import type { On } from "../databases.ts";
import {
  day,
  headOf,
  hire,
  idsOf,
  inCompany,
  managerOf,
  type Needs,
  newDepartment,
  newPerson,
  newPosition,
  servicesOn,
} from "./fixtures.ts";
import { Vault } from "../vault.ts";

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const some = Option.some;
const none = Option.none();

/** The refusals of some calls, made one after another. */
const refusalsOf = <R>(calls: ReadonlyArray<Effect.Effect<unknown, BizError.BizError, R>>) =>
  Effect.forEach(calls, (call) => refusalOf(call), { concurrency: 1 });

const otherTenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0000000000b2");

/** Every rule of stored employees, departments and positions, on one database. */
export const hrSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesOn(database), { buildPerTest: true })(`hr, ${name}`, (it) => {
    const test = <Refusal>(label: string, run: () => Effect.Effect<void, Refusal, Needs>) =>
      it.effect(label, (ctx) => Effect.andThen(guard(ctx), inCompany(Effect.suspend(run))));

    test("hires a person once for any day, and numbers them", () =>
      Effect.gen(function* () {
        const employees = yield* Employees.Employees;
        const parties = yield* Parties.Parties;
        const number = NumberSequence.DocumentNumber.make("OLD-7");
        const ana = yield* hire("ana", { number, workLocation: "Sydney" });
        const lee = yield* hire("lee");
        expect([ana.number, lee.number]).toEqual(["OLD-7", "E-0001"]);
        expect(yield* employees.get(ana.id)).toEqual(ana);
        expect((yield* parties.get(ana.partyId)).roles).toEqual(["employee"]);

        const shop = yield* parties.create({
          details: new Party.Organisation({ legalName: "Shop", tradingNames: [] }),
        });
        const later = { startsOn: day("1970-03-01") };
        expect(
          yield* refusalsOf([
            hire("shop", { partyId: shop.id }),
            hire("kim", { number }),
            hire("ana", { partyId: ana.partyId, ...later }),
            employees.terminate(ana.id, { endsOn: day("1959-12-31") }),
            employees.terminate(ana.id, { endsOn: day("1970-03-01") }),
            hire("ana", { partyId: ana.partyId, ...later }),
            employees.terminate(ana.id, { endsOn: day("1970-02-28") }),
          ]),
        ).toEqual([
          "hr.employee-not-person",
          "AlreadyExists",
          "hr.already-employed",
          "ValidationError",
          "Accepted",
          "hr.already-employed",
          "Accepted",
        ]);
        const again = yield* hire("ana", { partyId: ana.partyId, ...later });
        expect(
          yield* refusalsOf([
            employees.reinstate(ana.id),
            employees.update(again.id, { startsOn: day("1970-02-28") }),
            employees.update(again.id, { startsOn: day("1970-03-02") }),
          ]),
        ).toEqual(["hr.already-employed", "hr.already-employed", "Accepted"]);

        const recorded = yield* takeEvents(EmployeeEvent);
        const since = (employeeId: string) =>
          Array.filterMap(recorded, ({ type, aggregate, payload }) =>
            aggregate.id === employeeId ? Result.succeed({ type, payload }) : Result.failVoid,
          );
        const ids = { employeeId: ana.id, partyId: ana.partyId };
        expect(since(ana.id)).toEqual([
          { type: "hr.employee.hired", payload: ids },
          { type: "hr.employee.terminated", payload: ids },
          { type: "hr.employee.updated", payload: { ...ids, changed: ["endsOn"] } },
        ]);
        expect(Array.map(since(again.id), ({ type }) => type)).toEqual([
          "hr.employee.hired",
          "hr.employee.updated",
        ]);
      }));

    test("keeps an employee through their life, and refuses a change to what has changed", () =>
      Effect.gen(function* () {
        const employees = yield* Employees.Employees;
        const { id, audit } = yield* hire("ana");
        const away = yield* employees.update(id, { isOnLeave: true }, audit.version);
        expect(away.isOnLeave).toBe(true);
        const stale = yield* Effect.flip(employees.update(id, { isOnLeave: false }, audit.version));
        expect(stale._tag).toBe("ConcurrencyConflict");
        // The same again changes nothing, and says nothing.
        yield* takeEvents(EmployeeEvent);
        yield* employees.update(id, { isOnLeave: true });
        expect(yield* takeEvents(EmployeeEvent)).toEqual([]);

        expect(Audit.isArchived(yield* employees.archive(id))).toBe(true);
        expect((yield* employees.find({})).items).toEqual([]);
        expect(yield* refusalOf(employees.update(id, { isOnLeave: false }))).toBe(
          "InvalidTransition",
        );
        yield* employees.restore(id);
        yield* employees.terminate(id, { endsOn: day("1970-01-31") });
        expect((yield* employees.reinstate(id)).endsOn).toEqual(none);
        expect(Array.map(yield* takeEvents(EmployeeEvent), ({ type }) => type)).toEqual([
          "hr.employee.archived",
          "hr.employee.restored",
          "hr.employee.terminated",
          "hr.employee.reinstated",
        ]);
        const elsewhere = employees.get(id).pipe(Tenancy.withTenant(otherTenant));
        expect(yield* refusalOf(elsewhere)).toBe("NotFound");
      }));

    test("finds employees by where and when they work", () =>
      Effect.gen(function* () {
        const employees = yield* Employees.Employees;
        const sales = yield* newDepartment("sales");
        const clerk = yield* newPosition("Clerk");
        const ana = yield* hire("ana", { departmentId: some(sales.id) });
        const lee = yield* hire("lee", { positionId: some(clerk.id), managerId: some(ana.id) });
        const kim = yield* hire("kim", { startsOn: day("1970-02-01") });
        yield* employees.terminate(lee.id, { endsOn: day("1970-01-31") });
        const find = (query: Employee.EmployeeQuery) =>
          Effect.map(employees.find(query), ({ items }) => Array.sort(idsOf(items), O.String));
        expect(yield* find({ departmentIds: [sales.id] })).toEqual([ana.id]);
        expect(yield* find({ positionIds: [clerk.id] })).toEqual([lee.id]);
        expect(yield* find({ managerIds: [ana.id] })).toEqual([lee.id]);
        expect(yield* find({ managerIds: [] })).toEqual([]);
        expect(yield* find({ employedOn: day("1970-01-31") })).toEqual([ana.id, lee.id]);
        expect(yield* find({ employedOn: day("1970-02-01") })).toEqual([ana.id, kim.id]);
        expect(yield* find({ eq: { partyId: kim.partyId } })).toEqual([kim.id]);
      }));

    test("keeps departments a tree, and those in use", () =>
      Effect.gen(function* () {
        const departments = yield* Departments.Departments;
        const employees = yield* Employees.Employees;
        const all = yield* newDepartment("All");
        const sales = yield* newDepartment("sales", { parentId: all.id });
        const shop = yield* newDepartment("shop", { parentId: sales.id });
        const lee = yield* hire("lee", { departmentId: some(shop.id) });
        expect(
          yield* refusalsOf([
            newDepartment("ALL"),
            departments.update(all.id, { parentId: some(shop.id) }),
            departments.update(all.id, { parentId: some(all.id) }),
            departments.archive(sales.id),
            departments.archive(shop.id),
          ]),
        ).toEqual([
          "AlreadyExists",
          "hr.department-cycle",
          "hr.department-cycle",
          "hr.department-in-use",
          "hr.department-in-use",
        ]);
        // Lee is in the department until the last day is over.
        yield* employees.terminate(lee.id, { endsOn: day("1970-01-01") });
        expect(yield* refusalOf(departments.archive(shop.id))).toBe("hr.department-in-use");
        yield* TestClock.adjust("1 day");
        yield* departments.archive(shop.id);
        expect(
          yield* refusalsOf([
            newDepartment("shop"),
            newDepartment("till", { parentId: shop.id }),
            newDepartment("till", { headId: lee.id }),
            departments.archive(sales.id),
          ]),
        ).toEqual(["AlreadyExists", "ValidationError", "ValidationError", "Accepted"]);
        expect(yield* refusalOf(hire("kim", { departmentId: some(shop.id) }))).toBe(
          "ValidationError",
        );
        yield* departments.restore(sales.id);
        expect(idsOf((yield* departments.find({ search: "SAL" })).items)).toEqual([sales.id]);
      }));

    test("keeps positions a tree, and those that are held", () =>
      Effect.gen(function* () {
        const positions = yield* Positions.Positions;
        const employees = yield* Employees.Employees;
        const sales = yield* newDepartment("sales");
        const shop = yield* newDepartment("shop");
        const lead = yield* newPosition("Lead", { departmentId: sales.id });
        const clerk = yield* newPosition("Clerk", {
          reportsToId: lead.id,
          budget: Decimal.make("2.5"),
        });
        expect([lead.budget, (yield* positions.get(clerk.id)).budget]).toEqual([
          Decimal.one,
          Decimal.make("2.5"),
        ]);
        const ana = yield* hire("ana", { positionId: some(lead.id) });
        expect(ana.departmentId).toEqual(some(sales.id));
        const kept = yield* hire("lee", {
          positionId: some(lead.id),
          departmentId: some(shop.id),
        });
        expect(kept.departmentId).toEqual(some(shop.id));
        expect(
          yield* refusalsOf([
            positions.update(lead.id, { reportsToId: some(clerk.id) }),
            positions.archive(lead.id),
            positions.update(clerk.id, { reportsToId: none }),
            positions.archive(lead.id),
            employees.assign(ana.id, { positionId: some(clerk.id) }),
            employees.assign(kept.id, { positionId: none }),
            positions.archive(lead.id),
            employees.assign(ana.id, { positionId: some(lead.id) }),
          ]),
        ).toEqual([
          "hr.position-cycle",
          "hr.position-in-use",
          "Accepted",
          "hr.position-in-use",
          "Accepted",
          "Accepted",
          "Accepted",
          "ValidationError",
        ]);
        // Clerk is in no department, so Ana stays in hers.
        expect((yield* employees.get(ana.id)).departmentId).toEqual(some(sales.id));
        expect(Audit.isArchived(yield* positions.restore(lead.id))).toBe(false);
      }));

    test("lets nobody be their own manager, but takes one from another company", () =>
      Effect.gen(function* () {
        const employees = yield* Employees.Employees;
        const ana = yield* hire("ana");
        const lee = yield* hire("lee", { managerId: some(ana.id) });
        const kim = yield* hire("kim", { managerId: some(lee.id) });
        const [boss, foreign, desk] = yield* Effect.all(
          [hire("boss"), newDepartment("sales"), newPosition("Clerk")],
          { concurrency: 1 },
        ).pipe(inCompany);
        expect(
          yield* refusalsOf([
            employees.assign(ana.id, { managerId: some(ana.id) }),
            employees.assign(ana.id, { managerId: some(kim.id) }),
            employees.assign(ana.id, { departmentId: some(foreign.id) }),
            employees.assign(ana.id, { positionId: some(desk.id) }),
            employees.assign(ana.id, { managerId: some(boss.id) }),
          ]),
        ).toEqual([
          "hr.manager-cycle",
          "hr.manager-cycle",
          "ValidationError",
          "ValidationError",
          "Accepted",
        ]);
        expect(idsOf(yield* employees.managersOf(kim.id))).toEqual([lee.id, ana.id, boss.id]);
        expect(idsOf(yield* employees.reportsOf(boss.id))).toEqual([ana.id]);
      }));

    test("tells approvals who manages whom, as people move and leave", () =>
      Effect.gen(function* () {
        const employees = yield* Employees.Employees;
        const ceo = yield* hire("ceo");
        const ana = yield* hire("ana");
        const all = yield* newDepartment("all", { headId: ceo.id });
        const sales = yield* newDepartment("Sales", { headId: ana.id, parentId: all.id });
        const shop = yield* newDepartment("shop", { parentId: all.id });
        yield* employees.assign(ana.id, { departmentId: some(sales.id) });
        const lee = yield* hire("lee", { departmentId: some(sales.id) });
        const chain = Effect.map(employees.managersOf(lee.id), idsOf);

        expect(yield* managerOf("lee")).toBe("ana");
        expect(yield* chain).toEqual([ana.id, ceo.id]);
        expect(yield* managerOf("ana")).toBe("ceo");
        expect(yield* managerOf("ceo")).toBe("nobody");
        expect(yield* managerOf("stranger")).toBe("nobody");
        expect([yield* headOf("sales"), yield* headOf("shop"), yield* headOf("none")]).toEqual([
          "ana",
          "ceo",
          "nobody",
        ]);

        // Lee changes department, and comes back.
        yield* employees.assign(lee.id, { departmentId: some(shop.id) });
        expect(yield* managerOf("lee")).toBe("ceo");
        expect(yield* chain).toEqual([ceo.id]);
        yield* employees.assign(lee.id, { departmentId: some(sales.id) });
        expect(idsOf(yield* employees.reportsOf(ana.id))).toEqual([lee.id]);

        // Ana's last day is 2 January, in Sydney.
        yield* employees.terminate(ana.id, { endsOn: day("1970-01-02") });
        yield* TestClock.adjust("1 day");
        expect(yield* managerOf("lee")).toBe("ana");
        yield* TestClock.adjust("14 hours");
        expect(yield* managerOf("lee")).toBe("ceo");
        expect(yield* headOf("sales")).toBe("ceo");
        expect(yield* managerOf("ana")).toBe("nobody");
        expect(yield* employees.reportsOf(ana.id)).toEqual([]);
      }));

    test("asks nobody where the chart does not say who is meant", () =>
      Effect.gen(function* () {
        const parties = yield* Parties.Parties;
        const ana = yield* hire("ana");
        const lee = yield* hire("lee", { managerId: some(ana.id) });
        const sales = yield* newDepartment("sales", { headId: ana.id });
        // Lee also works for another company, which has a department of the same code.
        const other = yield* Effect.gen(function* () {
          const kim = yield* hire("kim");
          yield* hire("lee", { partyId: lee.partyId, managerId: some(kim.id) });
          yield* newDepartment("sales", { headId: kim.id });
          expect([yield* managerOf("lee"), yield* headOf("sales")]).toEqual(["kim", "kim"]);
          return yield* Tenancy.currentCompany;
        }).pipe(inCompany);
        expect([yield* managerOf("lee"), yield* headOf(sales.code)]).toEqual(["ana", "ana"]);
        expect(other).not.toBe(ana.companyId);
        // A third company has neither.
        expect(
          yield* inCompanyWith([])(
            Effect.all([managerOf("lee"), headOf("sales")], { concurrency: 1 }),
          ),
        ).toEqual(["nobody", "nobody"]);

        yield* parties.unlinkAccount(ana.partyId, { type: "User", id: "ana" });
        expect(yield* managerOf("lee")).toBe("nobody");
      }));

    test("holds its rules when commands run at once", () =>
      Effect.gen(function* () {
        const employees = yield* Employees.Employees;
        const atOnce = <R>(calls: ReadonlyArray<Effect.Effect<unknown, BizError.BizError, R>>) =>
          Effect.map(
            Effect.forEach(calls, (call) => refusalOf(call), { concurrency: "unbounded" }),
            (outcomes) => Array.sort(outcomes, O.String),
          ).pipe(TestClock.withLive);
        const partyId = yield* newPerson("ana");
        expect(yield* atOnce([hire("ana", { partyId }), hire("ana", { partyId })])).toEqual([
          "Accepted",
          "hr.already-employed",
        ]);
        const [lee, kim] = [yield* hire("lee"), yield* hire("kim")];
        expect(
          yield* atOnce([
            employees.assign(lee.id, { managerId: some(kim.id) }),
            employees.assign(kim.id, { managerId: some(lee.id) }),
          ]),
        ).toEqual(["Accepted", "hr.manager-cycle"]);
      }));

    test("moves the employees of a merged party to the one that replaced it", () =>
      Effect.gen(function* () {
        const employees = yield* Employees.Employees;
        const parties = yield* Parties.Parties;
        const { id, partyId } = yield* hire("ana");
        const survivor = yield* newPerson("anna");
        yield* parties.merge(survivor, [partyId]);
        yield* handleAll(yield* HrSubscriber.repointMerged);
        expect((yield* employees.get(id)).partyId).toBe(survivor);
      }));

    test("keeps personal details apart from the employee, and only once asked", () =>
      Effect.gen(function* () {
        const records = yield* PersonalRecords.PersonalRecords;
        const ana = yield* hire("ana");
        const contact = { name: "Sam", phone: "0400 000 000" };
        expect(yield* records.get(ana.id)).toEqual(none);
        const given = yield* records.set(ana.id, { dateOfBirth: some(day("1950-03-04")) });
        const next = yield* records.set(ana.id, { emergencyContacts: [contact] }, 1);
        expect(given.emergencyContacts).toEqual([]);
        expect(next).toMatchObject({ companyId: ana.companyId, emergencyContacts: [contact] });
        expect(next.dateOfBirth).toEqual(some("1950-03-04"));
        expect(yield* records.get(ana.id)).toEqual(some(next));

        const stranger = Employee.EmployeeId.make(ana.partyId);
        expect(
          yield* refusalsOf([
            records.set(ana.id, { dateOfBirth: none }, 1),
            records.get(stranger),
            records.set(stranger, {}),
            records.get(ana.id).pipe(Tenancy.withTenant(otherTenant)),
          ]),
        ).toEqual(["ConcurrencyConflict", "NotFound", "NotFound", "NotFound"]);
      }));

    test("keeps a tax number in the store of secrets alone, and one at a time", () =>
      Effect.gen(function* () {
        const numbers = yield* TaxNumbers.TaxNumbers;
        const { held, isStuck } = yield* Vault;
        const secrets = Effect.map(Ref.get(held), (all) =>
          Array.sort(Array.map(HashMap.toValues(all), Redacted.value), O.String),
        );
        const set = (value: string, version?: number) =>
          numbers.set(ana.id, { scheme: "AU.TFN", value: Redacted.make(value) }, version);
        const ana = yield* hire("ana");
        expect(yield* numbers.get(ana.id)).toEqual(none);
        expect(yield* refusalsOf([numbers.reveal(ana.id), numbers.remove(ana.id)])).toEqual([
          "NotFound",
          "NotFound",
        ]);

        yield* set("111");
        const { version } = (yield* set("222", 1)).audit;
        expect(version).toBe(2);
        expect(Redacted.value(yield* numbers.reveal(ana.id))).toBe("222");
        // A command that is refused leaves nothing behind.
        expect(yield* refusalsOf([set("333", 1), set(" ")])).toEqual([
          "ConcurrencyConflict",
          "ValidationError",
        ]);
        expect(yield* secrets).toEqual(["222"]);

        // Where the store won't delete, a new number still counts, and a removal is to be tried again.
        yield* Ref.set(isStuck, true);
        yield* set("444");
        expect(Redacted.value(yield* numbers.reveal(ana.id))).toBe("444");
        expect(yield* refusalsOf([numbers.remove(ana.id)])).toEqual(["Unavailable"]);
        expect(Redacted.value(yield* numbers.reveal(ana.id))).toBe("444");
        yield* Ref.set(isStuck, false);
        expect((yield* numbers.remove(ana.id)).held).toEqual(none);
        expect(yield* secrets).toEqual(["222"]);
        expect(yield* refusalsOf([numbers.reveal(ana.id)])).toEqual(["NotFound"]);
      }));

    test("keeps one tax number of two that are given at once", () =>
      Effect.gen(function* () {
        const numbers = yield* TaxNumbers.TaxNumbers;
        const { held } = yield* Vault;
        const ana = yield* hire("ana");
        yield* Effect.forEach(
          ["111", "222"],
          (value) => numbers.set(ana.id, { scheme: "AU.TFN", value: Redacted.make(value) }),
          { concurrency: "unbounded" },
        ).pipe(TestClock.withLive);
        const kept = Redacted.value(yield* numbers.reveal(ana.id));
        const left = Array.map(HashMap.toValues(yield* Ref.get(held)), Redacted.value);
        expect(left).toEqual([kept]);
      }));

    test("starts a command again that another was the first to keep something before", () =>
      Effect.gen(function* () {
        const records = yield* PersonalRecords.PersonalRecords;
        const { personalRecords } = yield* HrStores;
        const unitOfWork = yield* UnitOfWork.UnitOfWork;
        const { id, companyId } = yield* hire("ana");
        const read = yield* Deferred.make<void>();
        const overtaken = yield* Deferred.make<void>();
        const contact = { name: "Sam", phone: "0400 000 000" };
        const other = Deferred.await(read).pipe(
          Effect.andThen(records.set(id, { emergencyContacts: [contact] })),
          Effect.andThen(Deferred.succeed(overtaken, undefined)),
        );
        const [seen] = yield* Effect.all(
          [
            UnitOfWork.within(
              unitOfWork,
              Effect.gen(function* () {
                const found = yield* personalRecords.of(id);
                yield* Deferred.succeed(read, undefined);
                yield* Deferred.await(overtaken);
                if (Option.isSome(found)) return found.value.emergencyContacts;
                yield* personalRecords.insert(
                  new PersonalRecord.PersonalRecord({
                    id,
                    companyId,
                    dateOfBirth: none,
                    emergencyContacts: [],
                    audit: yield* Audit.created,
                  }),
                );

                return [];
              }),
            ),
            other,
          ],
          {
            concurrency: "unbounded",
          },
        ).pipe(TestClock.withLive);
        expect(seen).toEqual([contact]);
      }).pipe(HrStores.provide));

    test("puts no personal detail in an event, a log line or an error", () =>
      Effect.gen(function* () {
        const employees = yield* Employees.Employees;
        const records = yield* PersonalRecords.PersonalRecords;
        const numbers = yield* TaxNumbers.TaxNumbers;
        const { isStuck } = yield* Vault;
        const lines = MutableRef.make(Array.empty<string>());
        const logger = Logger.map(Logger.formatJson, (line) => {
          MutableRef.update(lines, Array.append(line));
        });
        const refusal = <A, F extends BizError.BizError, R>(call: Effect.Effect<A, F, R>) =>
          Effect.map(Effect.flip(call), (error) => encodeJson([error.message, error]));
        const ana = yield* hire("ana");
        const value = Redacted.make("123456782");
        const refusals = yield* Effect.gen(function* () {
          yield* records.set(ana.id, {
            dateOfBirth: some(day("1950-03-04")),
            emergencyContacts: [{ name: "Sam Secret", phone: "0400 000 000" }],
          });
          yield* numbers.set(ana.id, { scheme: "AU.TFN", value });
          yield* Ref.set(isStuck, true);
          const again = yield* numbers.set(ana.id, { scheme: "AU.TFN", value });
          yield* Effect.logInfo("Given", { again, number: yield* numbers.reveal(ana.id) });
          return yield* Effect.all(
            [
              numbers.set(ana.id, { scheme: "AU.TFN", value }, 1).pipe(refusal),
              records.set(ana.id, { dateOfBirth: some(day("1950-03-04")) }, 7).pipe(refusal),
              employees.terminate(ana.id, { endsOn: day("1950-03-04") }).pipe(refusal),
            ],
            { concurrency: 1 },
          );
        }).pipe(
          Effect.withLogger(logger),
          Effect.provideService(References.MinimumLogLevel, "All"),
        );
        const events = yield* takeEvents({
          ...EmployeeEvent,
          ...PersonalRecordEvent,
          ...TaxNumberEvent,
        });
        const logged = MutableRef.get(lines);
        expect(logged.join()).toContain("still in the secret store");
        expect(Array.map(events, ({ type }) => type)).toContain("hr.tax-number.set");
        const said = encodeJson([...events, ...logged, ...refusals]);
        const personal = ["123456782", "1950-03-04", "Sam Secret", "0400 000 000"];
        expect(Array.filter(personal, (each) => said.includes(each))).toEqual([]);
      }));
  });
