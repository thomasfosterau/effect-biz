/** What this module reads of others. */

import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as Units from "@thomasfosterau/effect-biz/catalogue/Units";
import type { LookUp } from "../../LookUp.js";

/** Reads what it makes, and of what. */
export const manufacturingLookUp: LookUp = {
  name: "manufacturing.look-up",
  actions: [Products.actions.action("list"), Units.actions.action("list")],
};
