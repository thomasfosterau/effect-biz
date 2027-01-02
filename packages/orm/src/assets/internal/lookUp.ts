/** What this module reads of others. */

import * as Departments from "@thomasfosterau/effect-biz/hr/Departments";
import * as Employees from "@thomasfosterau/effect-biz/hr/Employees";
import * as Locations from "@thomasfosterau/effect-biz/inventory/Locations";
import * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
import * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import type { LookUp } from "../../LookUp.js";

/** Reads where its assets go, and to whom. */
export const assetsLookUp: LookUp = {
  name: "assets.look-up",
  actions: [
    Employees.actions.action("read"),
    Departments.actions.action("read"),
    Warehouses.actions.action("read"),
    Locations.actions.action("read"),
  ],
};

/** Takes what becomes an asset out of stock. */
export const capitalising: LookUp = {
  name: "assets.capitalise",
  actions: [Stock.actions.action("withdraw")],
};
