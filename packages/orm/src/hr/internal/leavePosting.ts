/** What the leave ledger and leave requests do alike, over the stores. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as EmploymentContract from "@thomasfosterau/effect-biz/hr/EmploymentContract";
import * as LeaveEntry from "@thomasfosterau/effect-biz/hr/LeaveEntry";
import * as LeaveEntryEvent from "@thomasfosterau/effect-biz/hr/LeaveEntryEvent";
import type * as LeaveType from "@thomasfosterau/effect-biz/hr/LeaveType";
import * as Id from "@thomasfosterau/effect-biz/Id";
import { documents, everyPage, happened } from "@thomasfosterau/effect-biz/ProviderInternal";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import type { changing } from "./changing.js";

type Entry = LeaveEntry.LeaveEntry;

/** What an entry is made from: the rest is none unless given. */
type New = Pick<Entry, "companyId" | "employeeId" | "leaveTypeId" | "kind" | "on" | "amount"> &
  Partial<Entry>;

/** What reads and adds entries. */
export const posting = ({
  contracts,
  leaveEntries,
  leaveTypes,
  tools,
}: Pick<
  Effect.Success<typeof changing>,
  "contracts" | "leaveEntries" | "leaveTypes" | "tools"
>) => {
  const store = documents(LeaveEntry.ENTITY, leaveEntries, tools.recorder);

  /** Every entry of an employee that meets a condition. */
  const entriesOf = (
    employeeId: Employee.EmployeeId,
    query: Parameters<typeof leaveEntries.find>[0],
  ) => everyPage((page) => leaveEntries.find({ employeeIds: [employeeId], ...query }, page));

  const add = Effect.fnUntraced(function* (entry: New) {
    const id = yield* Effect.provideService(
      Id.generate(LeaveEntry.LeaveEntryId),
      Id.IdGenerator,
      tools.ids,
    );
    const next = new LeaveEntry.LeaveEntry({
      accruedFrom: Option.none(),
      accruedTo: Option.none(),
      reverses: Option.none(),
      source: Option.none(),
      note: Option.none(),
      ...entry,
      id,
      audit: yield* Audit.created,
    });
    return yield* store.insert({
      next,
      events: [happened(LeaveEntryEvent.Recorded, { entryId: id, employeeId: entry.employeeId })],
    });
  });

  return {
    entriesOf,
    add,
    /** Records the opposite of an entry, which checks nothing. */
    takeBack: (
      { id, companyId, employeeId, leaveTypeId, kind, on, amount, source }: Entry,
      note: Entry["note"] = Option.none(),
    ) =>
      add({
        companyId,
        employeeId,
        leaveTypeId,
        kind,
        on,
        amount: BigDecimal.negate(amount),
        reverses: Option.some(id),
        source,
        note,
      }),
    /** An active leave type of a company's, or else an error at the input's field. */
    activeType: Effect.fnUntraced(function* (
      companyId: Tenancy.CompanyId,
      leaveTypeId: LeaveType.LeaveTypeId,
    ) {
      const [type] = yield* leaveTypes.getMany([leaveTypeId]);
      if (type === undefined || type.companyId !== companyId || Audit.isArchived(type)) {
        return yield* BizError.invalid(["leaveTypeId"], "Not an active leave type of the company");
      }

      return type;
    }),
    /** An employee's contracts over some days. */
    segmentsOf: Effect.fnUntraced(function* (
      employee: Employee.Employee,
      days: EmploymentContract.Days,
    ) {
      if (Audit.isArchived(employee)) return [];
      const found = yield* everyPage((page) =>
        contracts.find({ employeeIds: [employee.id], overlapping: days }, page),
      );
      const ordered = Array.sortWith(found, ({ startsOn }): string => startsOn, O.String);

      return Array.flatMap(ordered, (contract) =>
        EmploymentContract.segmentsOf(contract, employee, days),
      );
    }),
  };
};
