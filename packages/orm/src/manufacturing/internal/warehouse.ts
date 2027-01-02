/** Which warehouse a company plans. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import type * as Location from "@thomasfosterau/effect-biz/inventory/Location";
import type * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import { Rules } from "@thomasfosterau/effect-biz/manufacturing/ProviderInternal";
import { refuseIf } from "@thomasfosterau/effect-biz/ProviderInternal";
import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Effect from "effect/Effect";
import { asPlanner } from "./planLookUp.js";

/** Refuses a warehouse that a company does not use. */
export const checkWarehouse = Effect.fnUntraced(function* (
  warehouses: Warehouses.Service,
  companyId: Tenancy.CompanyId,
  warehouseId: Location.WarehouseId,
) {
  const warehouse = yield* warehouses.get(warehouseId).pipe(asPlanner("Warehouses"));
  yield* refuseIf(warehouse.companyId !== companyId || Audit.isArchived(warehouse), () =>
    Rules.violation("warehouse", "It is no active warehouse of the company", { warehouseId }),
  );
});
