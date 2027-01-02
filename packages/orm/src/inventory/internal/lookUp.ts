/** What this module reads of others. */

import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as Units from "@thomasfosterau/effect-biz/catalogue/Units";
import type { LookUp } from "../../LookUp.js";

/** Reads what it stocks. */
export const inventoryLookUp: LookUp = {
  name: "inventory.look-up",
  actions: [Products.actions.action("list"), Units.actions.action("list")],
};
