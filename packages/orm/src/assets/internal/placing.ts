/** Checks where an asset goes and to whom, in the services of hr and inventory. */

import * as Asset from "@thomasfosterau/effect-biz/assets/Asset";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import type * as Department from "@thomasfosterau/effect-biz/hr/Department";
import * as Departments from "@thomasfosterau/effect-biz/hr/Departments";
import type * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as Employees from "@thomasfosterau/effect-biz/hr/Employees";
import * as Locations from "@thomasfosterau/effect-biz/inventory/Locations";
import * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import { refuseIf } from "@thomasfosterau/effect-biz/ProviderInternal";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { asSystem } from "../../internal/asSystem.js";
import { assetsLookUp } from "./lookUp.js";

/** What an input says of where an asset goes, and to whom. */
type Placing = Pick<Asset.TransferInput, "place" | "custodianId" | "departmentId">;

/** What an input names, when it names something. */
const named = <A>(value?: Option.Option<A>) => value ?? Option.none();

const as = (service: string) => asSystem(assetsLookUp.name, service);

/** One that is active and fits, or else an error at the input's field. */
const active = <A extends Audit.Audited, E extends BizError.BizError, R>(
  path: ReadonlyArray<string>,
  message: string,
  load: Effect.Effect<A, E | BizError.NotFound, R>,
  fits: (found: A) => boolean,
) => {
  const refusal = BizError.invalid(path, message);
  return load.pipe(
    Effect.catchTag("NotFound", () => Effect.fail(refusal)),
    Effect.tap((found) => refuseIf(Audit.isArchived(found) || !fits(found), () => refusal)),
  );
};

/** Checks what an input names, and refuses at its field what may not be there. */
export const placing = Effect.map(
  Effect.all(
    {
      employees: Employees.Employees,
      departments: Departments.Departments,
      warehouses: Warehouses.Warehouses,
      locations: Locations.Locations,
    },
    { concurrency: 1 },
  ),
  ({ employees, departments, warehouses, locations }) => {
    const custodian = (id: Employee.EmployeeId, on: CalendarDate.CalendarDate) =>
      active(
        ["custodianId"],
        "Not somebody who works for the tenant",
        as("Employees")(employees.get(id)),
        ({ endsOn }) => Option.match(endsOn, { onNone: () => true, onSome: (end) => end >= on }),
      );

    const department = (id: Department.DepartmentId, companyId: Tenancy.CompanyId) =>
      active(
        ["departmentId"],
        "Not an active department of the company",
        as("Departments")(departments.get(id)),
        (found) => found.companyId === companyId,
      );

    const inWarehouse = Effect.fnUntraced(function* (
      place: Extract<Asset.Place, { readonly kind: "warehouse" }>,
      companyId: Tenancy.CompanyId,
    ) {
      const { warehouseId, locationId } = place;
      yield* active(
        ["place", "warehouseId"],
        "Not an active warehouse of the company",
        as("Warehouses")(warehouses.get(warehouseId)),
        (found) => found.companyId === companyId,
      );
      if (locationId === undefined) return;
      yield* active(
        ["place", "locationId"],
        "Not an active location of the warehouse",
        as("Locations")(locations.get(locationId)),
        (found) => found.warehouseId === warehouseId,
      );
    });

    return Effect.fnUntraced(function* (
      input: Placing,
      companyId: Tenancy.CompanyId,
      on: CalendarDate.CalendarDate,
    ) {
      const place = named(input.place);
      if (Option.isSome(place) && place.value.kind === "warehouse") {
        yield* inWarehouse(place.value, companyId);
      }
      yield* Effect.transposeOption(
        Option.map(named(input.custodianId), (id) => custodian(id, on)),
      );
      yield* Effect.transposeOption(
        Option.map(named(input.departmentId), (id) => department(id, companyId)),
      );
    });
  },
);
