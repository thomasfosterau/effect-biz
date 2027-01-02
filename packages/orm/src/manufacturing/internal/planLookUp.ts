/** What planning reads of other modules. */

import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as SupplierProducts from "@thomasfosterau/effect-biz/catalogue/SupplierProducts";
import * as Units from "@thomasfosterau/effect-biz/catalogue/Units";
import * as Arrivals from "@thomasfosterau/effect-biz/inventory/Arrivals";
import * as ReplenishmentRules from "@thomasfosterau/effect-biz/inventory/ReplenishmentRules";
import * as Reservations from "@thomasfosterau/effect-biz/inventory/Reservations";
import * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
import * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import * as Planning from "@thomasfosterau/effect-biz/manufacturing/Planning";
import { asSystem } from "../../internal/asSystem.js";
import type { LookUp } from "../../LookUp.js";

/** Reads the stock, what is made and bought, and how long buying takes. */
export const planningLookUp: LookUp = {
  name: Planning.NAME,
  actions: [
    Products.actions.action("list"),
    Units.actions.action("list"),
    SupplierProducts.actions.action("list"),
    Warehouses.actions.action("read"),
    Stock.actions.action("read"),
    Reservations.actions.action("read"),
    Arrivals.actions.action("read"),
    ReplenishmentRules.actions.action("list"),
  ],
};

/** Asks a service as the system principal: whoever plans may have nothing to do with the stock. */
export const asPlanner = (service: string) => asSystem(Planning.NAME, service);
