/** What this module reads of others. */

import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as SupplierProducts from "@thomasfosterau/effect-biz/catalogue/SupplierProducts";
import * as Units from "@thomasfosterau/effect-biz/catalogue/Units";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import type { LookUp } from "../../LookUp.js";

/** Reads what it buys and of whom. */
export const purchasingLookUp: LookUp = {
  name: "purchasing.look-up",
  actions: [
    Parties.actions.action("read"),
    Profiles.supplierActions.action("read"),
    Products.actions.action("list"),
    Units.actions.action("list"),
    SupplierProducts.actions.action("list"),
  ],
};
