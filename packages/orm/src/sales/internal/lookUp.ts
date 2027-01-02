/** What this module reads of others. */

import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import type { LookUp } from "../../LookUp.js";

/** Reads what it sells and to whom. */
export const salesLookUp: LookUp = {
  name: "sales.look-up",
  actions: [
    Parties.actions.action("read"),
    Profiles.customerActions.action("read"),
    Products.actions.action("read"),
    Products.actions.action("list"),
  ],
};
