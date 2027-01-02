/** What this module reads of others. */

import * as PriceLists from "@thomasfosterau/effect-biz/catalogue/PriceLists";
import * as Locations from "@thomasfosterau/effect-biz/inventory/Locations";
import * as Warehouses from "@thomasfosterau/effect-biz/inventory/Warehouses";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type { LookUp } from "../../LookUp.js";

/** Reads where a store sells from and at which prices, and whom store credit is for. */
export const posLookUp: LookUp = {
  name: "pos.look-up",
  actions: [
    Warehouses.actions.action("read"),
    Locations.actions.action("read"),
    PriceLists.actions.action("read"),
    Parties.actions.action("read"),
  ],
};
