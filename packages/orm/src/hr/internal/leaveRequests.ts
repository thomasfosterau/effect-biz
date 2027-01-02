/** What `LeaveRequests` does, over the stores, and what an approval's end does to a request. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Company from "@thomasfosterau/effect-biz/Company";
import type * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as HolidayCalendar from "@thomasfosterau/effect-biz/HolidayCalendar";
import * as Department from "@thomasfosterau/effect-biz/hr/Department";
import type * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as LeaveEntry from "@thomasfosterau/effect-biz/hr/LeaveEntry";
import * as LeaveRequest from "@thomasfosterau/effect-biz/hr/LeaveRequest";
import * as LeaveRequestEvent from "@thomasfosterau/effect-biz/hr/LeaveRequestEvent";
import type * as LeaveRequests from "@thomasfosterau/effect-biz/hr/LeaveRequests";
import type * as LeaveType from "@thomasfosterau/effect-biz/hr/LeaveType";
import * as Id from "@thomasfosterau/effect-biz/Id";
import {
  type Decided,
  documents,
  everyPage,
  expecting,
  fieldsOf,
  happened,
  refuseIf,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import type * as ApprovalRequest from "@thomasfosterau/effect-biz/workflow/ApprovalRequest";
import { approving } from "@thomasfosterau/effect-biz/workflow/ProviderInternal";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { changing, forCompanyOf, violation } from "./changing.js";
import { posting } from "./leavePosting.js";

type Request = LeaveRequest.LeaveRequest;

/** What of a request may change. */
type Changes = Partial<Omit<Request, "id" | "companyId" | "employeeId" | "status" | "audit">>;

/** How an approval ended. */
export interface Verdict {
  readonly requestId: ApprovalRequest.RequestId;
  readonly outcome: "approved" | "rejected" | "withdrawn";
}

const checkInput = BizError.decodeUnknown(Schema.toType(LeaveRequest.CreateInput));

/** A request with some fields changed, its status with them, and the event that says so. */
const changed = (
  current: Request,
  changes: Changes,
  event: DomainEvent.DomainEvent<string, LeaveRequestEvent.Payload, unknown>,
): Decided<Request> => {
  const fields = { ...fieldsOf(current), ...changes };
  return {
    next: new LeaveRequest.LeaveRequest({ ...fields, status: LeaveRequest.statusOf(fields) }),
    events: [happened(event, LeaveRequestEvent.payloadOf(current))],
  };
};

/** Refuses a command that a request's status does not allow. */
const inState = (request: Request, allowed: ReadonlyArray<LeaveRequest.Status>, name: string) =>
  expecting(LeaveRequest.ENTITY, request, allowed, name);

/** The hours of a day among some, all together. */
const hoursOn = (all: ReadonlyArray<Pick<LeaveRequest.DayAway, "on" | "hours">>, on: string) =>
  BigDecimal.sumAll(
    Array.map(
      Array.filter(all, (each) => each.on === on),
      ({ hours }) => hours,
    ),
  );

/** What changes requests, and the ledger with them. */
const requesting = Effect.map(changing, (stores) => {
  const { leaveRequests, command, tools } = stores;
  const store = documents(LeaveRequest.ENTITY, leaveRequests, tools.recorder);
  const { add, entriesOf, takeBack } = posting(stores);

  return {
    stores,
    store,
    /** Changes a request, for its company. */
    change: <E, R>(
      id: LeaveRequest.LeaveRequestId,
      decide: (current: Request) => Effect.Effect<Decided<Request>, E, R>,
      version?: number,
    ) =>
      command(
        forCompanyOf(store.load(id, version), (current) =>
          Effect.flatMap(decide(current), (decided) => store.save(current, decided)),
        ),
      ),
    /** An approved request, whose days are taken from the balance. */
    approve: Effect.fnUntraced(function* (current: Request, mark: LeaveRequest.Mark) {
      const { id, companyId, employeeId, leaveTypeId, days } = current;
      yield* Effect.forEach(
        days,
        ({ on, amount }) =>
          add({
            companyId,
            employeeId,
            leaveTypeId,
            kind: "taking",
            on,
            amount: LeaveEntry.signed("taking", amount),
            source: Option.some({ entityKind: LeaveRequest.ENTITY, entityId: id }),
          }),
        { concurrency: 1, discard: true },
      );

      return changed(
        current,
        { submission: Option.none(), approved: Option.some(mark) },
        LeaveRequestEvent.Approved,
      );
    }),
    /** Gives back what an approval took. */
    giveBack: Effect.fnUntraced(function* ({ id, employeeId, leaveTypeId, from, to }: Request) {
      const entries = yield* entriesOf(employeeId, {
        eq: { leaveTypeId },
        range: { on: { gte: from, lte: to } },
      });
      yield* Effect.forEach(
        Array.filter(
          entries,
          ({ reverses, source }) =>
            Option.isNone(reverses) && Option.exists(source, (each) => each.entityId === id),
        ),
        (entry) => takeBack(entry),
        { concurrency: 1, discard: true },
      );
    }),
  };
});

/** What takes the end of an approval to the request that waits for it, if it still does. */
export const settling = Effect.map(
  requesting,
  ({ change, approve }) =>
    (id: LeaveRequest.LeaveRequestId, { requestId, outcome }: Verdict, mark: LeaveRequest.Mark) =>
      change(id, (current) => {
        if (!Option.exists(current.submission, (each) => each.requestId === requestId)) {
          return Effect.succeed({ next: current, events: [] });
        }
        const submission = Option.none();
        return Match.value(outcome).pipe(
          Match.when("approved", () => approve(current, mark)),
          Match.when("rejected", () =>
            Effect.succeed(
              changed(
                current,
                { submission, rejected: Option.some(mark) },
                LeaveRequestEvent.Rejected,
              ),
            ),
          ),
          Match.when("withdrawn", () =>
            Effect.succeed(
              changed(current, { submission, shortBy: Option.none() }, LeaveRequestEvent.Updated),
            ),
          ),
          Match.exhaustive,
        );
      }),
);

const build = ([
  { stores, store, change, approve, giveBack },
  companies,
  calendars,
  approvals,
]: readonly [
  Effect.Success<typeof requesting>,
  Company.CompanyRepository["Service"],
  HolidayCalendar.HolidayCalendars["Service"],
  Effect.Success<typeof approving>,
]) => {
  const { command, departments, employees, leaveEntries, leaveRequests, tools } = stores;
  const { activeType, entriesOf, segmentsOf } = posting(stores);

  /** The days on which an employee would work, each of which a contract covers. */
  const workedBy = Effect.fnUntraced(function* (
    employee: Employee.Employee,
    span: LeaveRequest.Span,
  ) {
    const segments = yield* segmentsOf(employee, span);
    const covered = Array.reduce(
      segments,
      0,
      (sum, { from, to }) => sum + CalendarDate.daysBetween(from, to) + 1,
    );
    yield* refuseIf(covered <= CalendarDate.daysBetween(span.from, span.to), () =>
      violation("leave-outside-contract", "No contract covers one of those days"),
    );
    const { country } = yield* companies.get(employee.companyId);
    const rostered = yield* Effect.forEach(
      segments,
      ({ from, to, terms }) =>
        Effect.map(
          calendars.holidaysBetween(
            from,
            to,
            Option.getOrElse(terms.region, () => ({ country })),
          ),
          (holidays) => ({
            from,
            to,
            terms,
            // A day of which only a part is a holiday is worked.
            holidays: Array.map(
              Array.filter(holidays, ({ hours }) => hours === undefined),
              ({ date }) => date,
            ),
          }),
        ),
      { concurrency: 1 },
    );

    return LeaveRequest.workedOn(rostered);
  });

  /** The days that leave is taken for, and how much of it, as the contract and the calendar are now. */
  const workOut = Effect.fnUntraced(function* (
    employee: Employee.Employee,
    { unit }: LeaveType.LeaveType,
    { from, to, partDays }: Pick<Request, "from" | "to" | "partDays">,
  ) {
    const worked = yield* workedBy(employee, { from, to });
    const days = yield* Effect.fromResult(
      Result.mapError(LeaveRequest.awayOn(worked, partDays, unit), () =>
        violation("leave-request-part-day", "A part of a day is longer than they work on it"),
      ),
    );
    yield* refuseIf(!Array.isReadonlyArrayNonEmpty(days), () =>
      violation("leave-request-empty", "They work on none of those days"),
    );

    return { worked, days };
  });

  /** Refuses days of which another request that was submitted has too much already. */
  const checkOverlap = Effect.fnUntraced(function* (
    { id, employeeId, from, to }: Request,
    { worked, days }: Effect.Success<ReturnType<typeof workOut>>,
  ) {
    const others = yield* everyPage((page) =>
      leaveRequests.find(
        {
          employeeIds: [employeeId],
          in: { status: ["submitted", "approved", "taken"] },
          range: { from: { lte: to }, to: { gte: from } },
        },
        page,
      ),
    );
    const away = Array.flatMap(others, (each) => (each.id === id ? [] : each.days));
    yield* refuseIf(
      Array.some(days, ({ on, hours }) =>
        BigDecimal.isGreaterThan(BigDecimal.sum(hoursOn(away, on), hours), hoursOn(worked, on)),
      ),
      () => violation("leave-request-overlap", "Another request is for one of those days"),
    );
  });

  /** How much leave is lacking for a request, without what others wait for. */
  const shortfallOf = Effect.fnUntraced(function* (
    { id, companyId, employeeId, leaveTypeId, from }: Request,
    days: ReadonlyArray<LeaveRequest.DayAway>,
  ) {
    const totals = yield* leaveEntries.totals({
      companyId,
      employeeId: Option.some(employeeId),
      asOf: CalendarDate.addDays(from, -1),
    });
    const later = yield* entriesOf(employeeId, {
      eq: { leaveTypeId },
      range: { on: { gte: from } },
    });
    const others = yield* everyPage((page) =>
      leaveRequests.find(
        { employeeIds: [employeeId], eq: { leaveTypeId, status: "submitted" } },
        page,
      ),
    );
    const waiting = Array.flatMap(others, (each) =>
      each.id === id
        ? []
        : Array.map(each.days, ({ on, amount }) => ({
            on,
            amount: LeaveEntry.signed("taking", amount),
          })),
    );
    const before = [
      ...Array.filter(totals, (each) => each.leaveTypeId === leaveTypeId),
      ...Array.filter(waiting, ({ on }) => on < from),
    ];

    return LeaveRequest.lacking(
      LeaveEntry.totalOf(before),
      [...later, ...Array.filter(waiting, ({ on }) => on >= from)],
      days,
    );
  });

  /** What a request falls short by, if its leave type warns of that; one that refuses it does. */
  const checkBalance = Effect.fnUntraced(function* (
    request: Request,
    { whenShort }: LeaveType.LeaveType,
    days: ReadonlyArray<LeaveRequest.DayAway>,
  ) {
    if (whenShort === "allow") return Option.none();
    const shortBy = yield* shortfallOf(request, days);
    yield* refuseIf(whenShort === "refuse" && Option.isSome(shortBy), () =>
      violation("leave-short", "There is not that much of the leave"),
    );

    return shortBy;
  });

  /** A department of the current company, and all that are part of it. */
  const departmentsFrom = Effect.fnUntraced(function* (root: Department.DepartmentId) {
    const companyId = yield* Tenancy.currentCompany;
    const { companyId: owner } = yield* departments.get(root);
    yield* refuseIf(
      owner !== companyId,
      () => new BizError.NotFound({ entity: Department.ENTITY, id: root }),
    );
    const all = yield* everyPage((page) =>
      departments.find({ eq: { companyId }, archived: "include" }, page),
    );
    const below = (ids: ReadonlyArray<Department.DepartmentId>): typeof ids =>
      Array.flatMap(ids, (id) => [
        id,
        ...below(
          Array.map(
            Array.filter(all, ({ parentId }) => Option.contains(parentId, id)),
            (child) => child.id,
          ),
        ),
      ]);

    return below([root]);
  });

  const markNow = Effect.map(Audit.stamp, ({ at, by }): LeaveRequest.Mark => ({ at, by }));

  const implementation: LeaveRequests.Implementation = {
    get: leaveRequests.get,
    find: (query, request) => leaveRequests.find(query, request),
    create: ({ note, partDays = [], ...input }) =>
      command(
        forCompanyOf(employees.get(input.employeeId), (employee) =>
          Effect.gen(function* () {
            const { companyId } = employee;
            const type = yield* activeType(companyId, input.leaveTypeId);
            const { days } = yield* workOut(employee, type, { ...input, partDays });
            const id = yield* Effect.provideService(
              Id.generate(LeaveRequest.LeaveRequestId),
              Id.IdGenerator,
              tools.ids,
            );
            const next = new LeaveRequest.LeaveRequest({
              ...input,
              id,
              companyId,
              partDays,
              days,
              note: Option.fromUndefinedOr(note),
              status: "draft",
              shortBy: Option.none(),
              submission: Option.none(),
              approved: Option.none(),
              rejected: Option.none(),
              taken: Option.none(),
              cancelled: Option.none(),
              audit: yield* Audit.created,
            });
            return yield* store.insert({
              next,
              events: [happened(LeaveRequestEvent.Created, LeaveRequestEvent.payloadOf(next))],
            });
          }),
        ),
      ),
    update: (id, input, version) =>
      change(
        id,
        (current) =>
          Effect.gen(function* () {
            yield* inState(current, ["draft"], "update");
            const { employeeId, companyId } = current;
            const { leaveTypeId, from, to, partDays, note } = { ...fieldsOf(current), ...input };
            yield* checkInput({ employeeId, leaveTypeId, from, to, partDays });
            const type = yield* activeType(companyId, leaveTypeId);
            const employee = yield* employees.get(employeeId);
            const { days } = yield* workOut(employee, type, { from, to, partDays });

            return changed(
              current,
              { leaveTypeId, from, to, partDays, note, days },
              LeaveRequestEvent.Updated,
            );
          }),
        version,
      ),
    submit: (id, version) =>
      change(
        id,
        (current) =>
          Effect.gen(function* () {
            yield* inState(current, ["draft"], "submit");
            const employee = yield* employees.get(current.employeeId);
            const type = yield* activeType(current.companyId, current.leaveTypeId);
            const worked = yield* workOut(employee, type, current);
            const { days } = worked;
            yield* checkOverlap(current, worked);
            const shortBy = yield* checkBalance(current, type, days);
            const [department] = yield* departments.getMany(Option.toArray(employee.departmentId));
            const submission = yield* approvals.ask(
              LeaveRequest.ENTITY,
              id,
              department === undefined ? {} : { department: department.code },
            );
            if (Option.isNone(submission)) {
              const ready = new LeaveRequest.LeaveRequest({ ...fieldsOf(current), days, shortBy });
              return yield* approve(ready, yield* markNow);
            }

            return changed(current, { days, shortBy, submission }, LeaveRequestEvent.Submitted);
          }),
        version,
      ),
    revise: (id, version) =>
      change(
        id,
        (current) =>
          Effect.gen(function* () {
            yield* inState(current, ["submitted", "rejected"], "revise");
            yield* approvals.withdraw(current.submission);

            return changed(
              current,
              { submission: Option.none(), rejected: Option.none(), shortBy: Option.none() },
              LeaveRequestEvent.Updated,
            );
          }),
        version,
      ),
    cancel: (id, version) =>
      change(
        id,
        (current) =>
          Effect.gen(function* () {
            yield* inState(current, ["draft", "submitted", "approved", "rejected"], "cancel");
            yield* approvals.withdraw(current.submission);
            if (Option.isSome(current.approved)) yield* giveBack(current);

            return changed(
              current,
              { submission: Option.none(), cancelled: Option.some(yield* markNow) },
              LeaveRequestEvent.Cancelled,
            );
          }),
        version,
      ),
    confirm: (id, { source } = {}, version) =>
      change(
        id,
        (current) =>
          Effect.gen(function* () {
            yield* inState(current, ["approved"], "confirm");
            const taken = { ...(yield* markNow), source: Option.fromUndefinedOr(source) };

            return changed(current, { taken: Option.some(taken) }, LeaveRequestEvent.Taken);
          }),
        version,
      ),
    calendar: Effect.fnUntraced(function* ({ days: { from, to }, departmentId }) {
      const companyId = yield* Tenancy.currentCompany;
      const departmentIds =
        departmentId === undefined ? undefined : yield* departmentsFrom(departmentId);
      const found = yield* everyPage((page) =>
        leaveRequests.find(
          {
            eq: { companyId },
            in: { status: ["approved", "taken"] },
            range: { from: { lte: to }, to: { gte: from } },
            sort: [{ field: "from", direction: "asc" }],
            ...(departmentIds !== undefined && { departmentIds }),
          },
          page,
        ),
      );

      return Array.filter(
        Array.map(found, ({ id, employeeId, days }) => ({
          requestId: id,
          employeeId,
          days: Array.map(
            Array.filter(days, ({ on }) => from <= on && on <= to),
            ({ on, hours }) => ({ on, hours }),
          ),
        })),
        ({ days }) => Array.isReadonlyArrayNonEmpty(days),
      );
    }),
  };
  return implementation;
};

/** What `LeaveRequests` calls. */
export const leaveRequests = Effect.map(
  Effect.all([requesting, Company.CompanyRepository, HolidayCalendar.HolidayCalendars, approving], {
    concurrency: 1,
  }),
  build,
);
