/** What employees' leave comes to, over the stores. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import type * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import type * as LeaveEntry from "@thomasfosterau/effect-biz/hr/LeaveEntry";
import type * as LeaveType from "@thomasfosterau/effect-biz/hr/LeaveType";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import { everyPage } from "@thomasfosterau/effect-biz/ProviderInternal";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import type { HrStores } from "./stores.js";

type Stores = Pick<HrStores["Service"], "leaveTypes" | "leaveEntries">;

/** Every leave type of a company, archived or not, by code. */
export const leaveTypesOf = ({ leaveTypes }: Stores, companyId: Tenancy.CompanyId) =>
  Effect.map(
    everyPage((page) => leaveTypes.find({ eq: { companyId }, archived: "include" }, page)),
    Array.sortWith(({ code }: LeaveType.LeaveType): string => code, O.String),
  );

/** How much leave an employee has at the end of a day: of each active type, and of others of which there is some. */
export const balancesOf = Effect.fnUntraced(function* (
  stores: Stores,
  { id, companyId }: Pick<Employee.Employee, "id" | "companyId">,
  asOf: CalendarDate.CalendarDate,
) {
  const types = yield* leaveTypesOf(stores, companyId);
  const totals = yield* stores.leaveEntries.totals({
    companyId,
    employeeId: Option.some(id),
    asOf,
  });
  const balances = Array.map(types, (type) => ({
    type,
    amount: Option.match(
      Array.findFirst(totals, ({ leaveTypeId }) => leaveTypeId === type.id),
      { onNone: () => Decimal.zero, onSome: ({ amount }) => amount },
    ),
  }));

  return Array.filter(
    balances,
    ({ type, amount }) => !Audit.isArchived(type) || !BigDecimal.isZero(amount),
  );
});

/** A balance as the services give it. */
export const balanceOf = ({
  type: { id, code, unit },
  amount,
}: Effect.Success<ReturnType<typeof balancesOf>>[number]): LeaveEntry.Balance => ({
  leaveTypeId: id,
  code,
  unit,
  amount,
});
