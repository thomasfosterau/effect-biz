import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Country from "@thomasfosterau/effect-biz/Country";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Employees from "@thomasfosterau/effect-biz/hr/Employees";
import * as EmploymentContracts from "@thomasfosterau/effect-biz/hr/EmploymentContracts";
import type * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as LeaveLedger from "@thomasfosterau/effect-biz/hr/LeaveLedger";
import * as LeaveRequest from "@thomasfosterau/effect-biz/hr/LeaveRequest";
import * as LeaveRequestEvent from "@thomasfosterau/effect-biz/hr/LeaveRequestEvent";
import * as LeaveRequests from "@thomasfosterau/effect-biz/hr/LeaveRequests";
import type * as LeaveType from "@thomasfosterau/effect-biz/hr/LeaveType";
import * as LeaveTypes from "@thomasfosterau/effect-biz/hr/LeaveTypes";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as ApprovalPolicies from "@thomasfosterau/effect-biz/workflow/ApprovalPolicies";
import type * as ApprovalPolicy from "@thomasfosterau/effect-biz/workflow/ApprovalPolicy";
import * as Approvals from "@thomasfosterau/effect-biz/workflow/Approvals";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";
import * as HrSubscriber from "../../src/hr/HrSubscriber.ts";
import type { On } from "../databases.ts";
import { handleAll, refusalOf, takeEvents } from "../sales/fixtures.ts";
import {
  day,
  hire,
  idsOf,
  inCompany,
  type Needs,
  newDepartment,
  servicesOn,
  startContract,
} from "./fixtures.ts";

const shown = Schema.encodeSync(Decimal.Decimal);

const refusalsOf = <R>(calls: ReadonlyArray<Effect.Effect<unknown, BizError.BizError, R>>) =>
  Effect.forEach(calls, (call) => refusalOf(call), { concurrency: 1 });

const otherTenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0000000000b2");

/** Runs an effect as another user of the company. */
const as =
  (name: string) =>
  <A, E, R>(self: Effect.Effect<A, E, R>) =>
    self.pipe(
      Authorization.withActor(),
      Auth.Authorizer.CurrentPrincipal.provide(Auth.Entity.ref("User", name)),
    );

const newType = (input: Partial<LeaveType.CreateInput> = {}) =>
  LeaveTypes.LeaveTypes.use((types) =>
    types.create({ code: "annual", name: "Annual leave", unit: "hour", isPaid: true, ...input }),
  );

/** Who has to approve leave. */
const policy = (...steps: ReadonlyArray<ApprovalPolicy.Step>) =>
  ApprovalPolicies.ApprovalPolicies.use((policies) =>
    policies.create({ documentType: LeaveRequest.ENTITY, rules: [{ name: "all", steps }] }),
  );

/** Lee, on 38 hours a week, who reports to Kim; leave; and that Kim approves it. */
const team = Effect.fnUntraced(function* (input: Partial<LeaveType.CreateInput> = {}) {
  const kim = yield* hire("kim");
  const lee = yield* hire("lee");
  yield* Employees.Employees.use((employees) =>
    employees.assign(lee.id, { managerId: Option.some(kim.id) }),
  );
  const { id: contractId } = yield* startContract(lee.id, "1970-01-01");
  const { id: leaveTypeId } = yield* newType(input);
  yield* policy({ name: "manager", approvers: { kind: "manager" } });

  return { kim, lee, contractId, leaveTypeId };
});

/** Gives somebody leave. */
const grant = (
  employeeId: Employee.EmployeeId,
  leaveTypeId: LeaveType.LeaveTypeId,
  amount: string,
) =>
  LeaveLedger.LeaveLedger.use((ledger) =>
    ledger.record({
      employeeId,
      leaveTypeId,
      kind: "adjustment",
      on: day("1970-01-01"),
      amount: Decimal.make(amount),
    }),
  );

/** What somebody has left of the one leave type at the end of January. */
const left = (employeeId: Employee.EmployeeId) =>
  LeaveLedger.LeaveLedger.use((ledger) =>
    Effect.map(
      ledger.balances(employeeId, day("1970-01-31")),
      Array.map(({ amount }) => shown(amount)),
    ),
  );

const ask = (
  employeeId: Employee.EmployeeId,
  leaveTypeId: LeaveType.LeaveTypeId,
  from: string,
  to: string,
  rest: Partial<LeaveRequest.CreateInput> = {},
) =>
  LeaveRequests.LeaveRequests.use((requests) =>
    requests.create({
      employeeId,
      leaveTypeId,
      from: day(`1970-01-${from}`),
      to: day(`1970-01-${to}`),
      ...rest,
    }),
  );

const submit = ({ id }: Pick<LeaveRequest.LeaveRequest, "id">) =>
  LeaveRequests.LeaveRequests.use((requests) => requests.submit(id)).pipe(as("lee"));

const cancel = ({ id }: Pick<LeaveRequest.LeaveRequest, "id">) =>
  LeaveRequests.LeaveRequests.use((requests) => requests.cancel(id)).pipe(as("lee"));

const reread = ({ id }: Pick<LeaveRequest.LeaveRequest, "id">) =>
  LeaveRequests.LeaveRequests.use((requests) => requests.get(id));

/** Has every decision that was made take effect. */
const settle = Effect.flatMap(HrSubscriber.applyLeaveDecisions, handleAll);

/** Gives somebody's decision on a request that waits, and has it take effect. */
const decide = (
  name: string,
  { submission }: LeaveRequest.LeaveRequest,
  outcome: "approve" | "reject",
) =>
  Effect.gen(function* () {
    const approvals = yield* Approvals.Approvals;
    const { requestId } = yield* Effect.orDie(Effect.fromOption(submission));
    const decision =
      outcome === "approve"
        ? approvals.approve(requestId)
        : approvals.reject(requestId, { reason: "Too busy" });
    yield* decision.pipe(as(name));
    yield* settle;
  });

const daysOf = ({ days }: LeaveRequest.LeaveRequest) =>
  Array.map(days, ({ on, amount }) => `${on.slice(8)}: ${shown(amount)}`);

/** Every rule of stored leave requests, on one database. It is 1 January 1970 in Sydney as each begins. */
export const leaveRequestSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(servicesOn(database), { buildPerTest: true })(`leave requests, ${name}`, (it) => {
    const test = <Refusal>(label: string, run: () => Effect.Effect<void, Refusal, Needs>) =>
      it.effect(label, (ctx) => Effect.andThen(guard(ctx), inCompany(Effect.suspend(run))));

    test("works out the days from the contract, without the public holidays of where they work", () =>
      Effect.gen(function* () {
        const { lee, contractId, leaveTypeId } = yield* team();
        const created = yield* ask(lee.id, leaveTypeId, "23", "28", {
          partDays: [{ on: day("1970-01-23"), hours: Decimal.make("3") }],
          note: "A wedding",
        });
        expect(daysOf(created)).toEqual(["23: 3", "27: 7.6", "28: 7.6"]);
        expect(created.status).toBe("draft");
        expect(yield* reread(created)).toEqual(created);

        yield* EmploymentContracts.EmploymentContracts.use((contracts) =>
          contracts.vary(contractId, {
            effectiveFrom: day("1970-01-27"),
            changes: {
              region: Option.some({
                country: Country.CountryCode.make("AU"),
                subdivision: "NSW",
              }),
            },
          }),
        );
        const requests = yield* LeaveRequests.LeaveRequests;
        const moved = yield* requests.update(created.id, { note: Option.none() });
        expect(daysOf(moved)).toEqual(["23: 3", "28: 7.6"]);
        expect(moved.note).toEqual(Option.none());
      }));

    test("refuses days that nobody works, that no contract covers, or that are not in order", () =>
      Effect.gen(function* () {
        const { kim, lee, leaveTypeId } = yield* team();
        const requests = yield* LeaveRequests.LeaveRequests;
        const other = yield* newType({ code: "other" });
        yield* LeaveTypes.LeaveTypes.use((types) => types.archive(other.id));
        const draft = yield* ask(lee.id, leaveTypeId, "05", "09", {
          partDays: [{ on: day("1970-01-09"), hours: Decimal.make("2") }],
        });
        const part = (on: string, hours: string) => ({
          partDays: [{ on: day(on), hours: Decimal.make(hours) }],
        });
        expect(
          yield* refusalsOf([
            ask(lee.id, leaveTypeId, "10", "11"),
            ask(kim.id, leaveTypeId, "05", "05"),
            ask(lee.id, leaveTypeId, "05", "06", part("1970-01-05", "7.7")),
            ask(lee.id, leaveTypeId, "26", "27", part("1970-01-26", "1")),
            ask(lee.id, other.id, "05", "05"),
            requests.update(draft.id, { to: day("1970-01-04") }),
            requests.update(draft.id, { to: day("1970-01-08") }),
            requests.update(draft.id, { to: day("1970-01-08"), partDays: [] }, 7),
            requests.get(draft.id).pipe(Tenancy.withTenant(otherTenant)),
          ]),
        ).toEqual([
          "hr.leave-request-empty",
          "hr.leave-outside-contract",
          "hr.leave-request-part-day",
          "hr.leave-request-part-day",
          "ValidationError",
          "ValidationError",
          "ValidationError",
          "ConcurrencyConflict",
          "NotFound",
        ]);
      }));

    test("takes leave once the manager approves it, and gives it back when it is given up", () =>
      Effect.gen(function* () {
        const { lee, leaveTypeId } = yield* team();
        const ledger = yield* LeaveLedger.LeaveLedger;
        yield* grant(lee.id, leaveTypeId, "38");
        const draft = yield* ask(lee.id, leaveTypeId, "05", "06");
        yield* takeEvents(LeaveRequestEvent);
        const waiting = yield* submit(draft);
        expect(waiting.status).toBe("submitted");
        expect(yield* left(lee.id)).toEqual(["38"]);

        yield* decide("kim", waiting, "approve");
        const approved = yield* reread(draft);
        expect(approved).toMatchObject({
          status: "approved",
          submission: Option.none(),
          approved: { value: { by: "kim" } },
        });
        expect(yield* left(lee.id)).toEqual(["22.8"]);

        // Nobody takes back what a request took, but by giving the request up.
        const { items } = yield* ledger.find({ eq: { kind: "taking" } });
        expect(
          Array.sort(
            Array.map(items, ({ on }): string => on),
            O.String,
          ),
        ).toEqual(["1970-01-05", "1970-01-06"]);
        expect(yield* refusalsOf(Array.map(items, (entry) => ledger.reverse(entry.id)))).toEqual([
          "hr.leave-not-reversible",
          "hr.leave-not-reversible",
        ]);

        const forged = ledger.record({
          employeeId: lee.id,
          leaveTypeId,
          kind: "taking",
          on: day("1970-01-07"),
          amount: Decimal.one,
          source: { entityKind: LeaveRequest.ENTITY, entityId: draft.id },
        });
        expect(yield* refusalOf(forged)).toBe("ValidationError");

        expect((yield* cancel(draft)).status).toBe("cancelled");
        expect(yield* left(lee.id)).toEqual(["38"]);
        yield* settle;
        expect(yield* refusalsOf([cancel(draft), submit(draft)])).toEqual([
          "InvalidTransition",
          "InvalidTransition",
        ]);
        expect(
          Array.map(yield* takeEvents(LeaveRequestEvent), ({ type, payload }) => [type, payload]),
        ).toEqual(
          Array.map(["submitted", "approved", "cancelled"], (what) => [
            `hr.leave-request.${what}`,
            { requestId: draft.id, employeeId: lee.id },
          ]),
        );
      }));

    test("takes nothing for a request that is rejected, withdrawn or given up while it waits", () =>
      Effect.gen(function* () {
        const { lee, leaveTypeId } = yield* team();
        const requests = yield* LeaveRequests.LeaveRequests;
        const approvals = yield* Approvals.Approvals;
        yield* grant(lee.id, leaveTypeId, "38");
        const draft = yield* ask(lee.id, leaveTypeId, "05", "06");
        yield* decide("kim", yield* submit(draft), "reject");
        expect((yield* reread(draft)).status).toBe("rejected");

        expect((yield* requests.revise(draft.id).pipe(as("lee"))).status).toBe("draft");
        const again = yield* submit(draft);
        const { requestId } = yield* Effect.orDie(Effect.fromOption(again.submission));
        yield* approvals.withdraw(requestId).pipe(as("lee"));
        yield* settle;
        expect((yield* reread(draft)).status).toBe("draft");

        // A decision that comes after the request was given up changes nothing.
        yield* submit(draft);
        yield* cancel(draft);
        yield* settle;
        expect((yield* reread(draft)).status).toBe("cancelled");
        expect(yield* left(lee.id)).toEqual(["38"]);
      }));

    test("refuses leave that is not there, without what other requests wait for", () =>
      Effect.gen(function* () {
        const { lee, leaveTypeId } = yield* team();
        const requests = yield* LeaveRequests.LeaveRequests;
        yield* grant(lee.id, leaveTypeId, "16");
        const first = yield* submit(yield* ask(lee.id, leaveTypeId, "06", "06"));
        const second = yield* submit(yield* ask(lee.id, leaveTypeId, "08", "08"));
        const third = yield* ask(lee.id, leaveTypeId, "05", "05");
        expect(yield* refusalOf(submit(third))).toBe("hr.leave-short");
        yield* requests.update(third.id, {
          partDays: [{ on: day("1970-01-05"), hours: Decimal.make("0.8") }],
        });
        yield* submit(third);

        yield* cancel(first);
        yield* decide("kim", second, "approve");
        expect(yield* left(lee.id)).toEqual(["8.4"]);
      }));

    test("says how much is lacking where the leave type warns of it, and nothing where it allows it", () =>
      Effect.gen(function* () {
        const { lee, leaveTypeId } = yield* team({ whenShort: "warn" });
        yield* grant(lee.id, leaveTypeId, "10");
        const waiting = yield* submit(yield* ask(lee.id, leaveTypeId, "05", "06"));
        expect(Option.map(waiting.shortBy, shown)).toEqual(Option.some("5.2"));
        yield* decide("kim", waiting, "approve");
        expect(yield* left(lee.id)).toEqual(["-5.2"]);

        const unpaid = yield* newType({ code: "unpaid", unit: "day", whenShort: "allow" });
        const { shortBy } = yield* submit(yield* ask(lee.id, unpaid.id, "08", "08"));
        expect(shortBy).toEqual(Option.none());
      }));

    test("lets one day be asked for once, but for parts of it that fit together", () =>
      Effect.gen(function* () {
        const { lee, leaveTypeId } = yield* team({ whenShort: "allow" });
        const part = (hours: string) => ({
          partDays: [{ on: day("1970-01-06"), hours: Decimal.make(hours) }],
        });
        const whole = yield* ask(lee.id, leaveTypeId, "05", "06", part("3.6"));
        yield* submit(whole);
        const parts = yield* Effect.forEach(
          ["4.1", "4"],
          (hours) => ask(lee.id, leaveTypeId, "06", "07", part(hours)),
          { concurrency: 1 },
        );
        expect(yield* refusalsOf(Array.map(parts, submit))).toEqual([
          "hr.leave-request-overlap",
          "Accepted",
        ]);
        const again = yield* ask(lee.id, leaveTypeId, "05", "05");
        expect(yield* refusalOf(submit(again))).toBe("hr.leave-request-overlap");
        yield* cancel(whole);
        expect(yield* refusalOf(submit(again))).toBe("Accepted");
      }));

    test("takes the last of somebody's leave for one request, when two are submitted at once", () =>
      Effect.gen(function* () {
        const { lee, leaveTypeId } = yield* team();
        yield* grant(lee.id, leaveTypeId, "8");
        const drafts = yield* Effect.forEach(
          ["05", "06"],
          (on) => ask(lee.id, leaveTypeId, on, on),
          { concurrency: 1 },
        );
        const outcomes = yield* Effect.all(
          Array.map(drafts, (draft) => refusalOf(submit(draft))),
          { concurrency: "unbounded" },
        ).pipe(TestClock.withLive);
        expect(Array.sort(outcomes, O.String)).toEqual(["Accepted", "hr.leave-short"]);
      }));

    test("approves at once what the policy asks nobody for, and keeps what payroll paid", () =>
      Effect.gen(function* () {
        const ana = yield* hire("lee");
        yield* startContract(ana.id, "1970-01-01");
        const { id: leaveTypeId } = yield* newType({ unit: "day" });
        yield* grant(ana.id, leaveTypeId, "3");
        const requests = yield* LeaveRequests.LeaveRequests;
        const draft = yield* ask(ana.id, leaveTypeId, "05", "06");
        expect(yield* refusalOf(submit(draft))).toBe("approval.no-policy");
        yield* policy();
        expect((yield* submit(draft)).status).toBe("approved");
        expect(yield* left(ana.id)).toEqual(["1"]);

        const source = { entityKind: "PayRun", entityId: "0190a6e4-1c2d-7abc-8def-0123456789ab" };
        const taken = yield* requests.confirm(draft.id, { source });
        expect(taken).toMatchObject({
          status: "taken",
          taken: { value: { source: { value: source } } },
        });
        expect(yield* refusalOf(cancel(draft))).toBe("InvalidTransition");
        expect(yield* refusalOf(requests.confirm(draft.id))).toBe("InvalidTransition");
        expect(yield* left(ana.id)).toEqual(["1"]);
      }));

    test("shows who of a department and its parts is away, by approved leave alone", () =>
      Effect.gen(function* () {
        const requests = yield* LeaveRequests.LeaveRequests;
        const { id: leaveTypeId } = yield* newType({ whenShort: "allow" });
        yield* policy();
        const sales = yield* newDepartment("SALES");
        const shop = yield* newDepartment("SHOP", { parentId: sales.id });
        const support = yield* newDepartment("SUPPORT");
        const people = yield* Effect.forEach(
          [
            ["lee", sales.id, "08", "12"],
            ["kim", shop.id, "05", "08"],
            ["max", support.id, "07", "07"],
          ] as const,
          ([who, departmentId, from, to]) =>
            Effect.gen(function* () {
              const { id } = yield* hire(who, { departmentId: Option.some(departmentId) });
              yield* startContract(id, "1970-01-01");
              const request = yield* ask(id, leaveTypeId, from, to);
              yield* submit(request);

              return { id, request };
            }),
          { concurrency: 1 },
        );
        const [lee, kim, max] = idsOf(people);
        yield* ask(people[0].id, leaveTypeId, "06", "06");

        const away = (from: string, to: string, departmentId?: typeof sales.id) =>
          Effect.map(
            requests.calendar({
              days: { from: day(`1970-01-${from}`), to: day(`1970-01-${to}`) },
              ...(departmentId !== undefined && { departmentId }),
            }),
            Array.map(({ employeeId, days }) => [
              employeeId,
              ...Array.map(days, ({ on, hours }) => `${on.slice(8)}: ${shown(hours)}`),
            ]),
          );
        expect(yield* away("07", "08")).toEqual([
          [kim, "07: 7.6", "08: 7.6"],
          [max, "07: 7.6"],
          [lee, "08: 7.6"],
        ]);
        expect(yield* away("08", "31", sales.id)).toEqual([
          [kim, "08: 7.6"],
          [lee, "08: 7.6", "09: 7.6", "12: 7.6"],
        ]);
        expect(yield* away("05", "31", shop.id)).toHaveLength(1);
        // Lee works on no day of a weekend.
        expect(yield* away("10", "11")).toEqual([]);

        const found = yield* requests.find({
          departmentIds: [sales.id, support.id],
          eq: { status: "approved" },
        });
        expect(
          Array.sort(
            Array.map(found.items, ({ employeeId }): string => employeeId),
            O.String,
          ),
        ).toEqual(
          Array.sort(
            Array.map([lee, max], (id) => `${id}`),
            O.String,
          ),
        );
      }));
  });
