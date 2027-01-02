/** What this module asks of others. */

import * as Pricing from "@thomasfosterau/effect-biz/catalogue/Pricing";
import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as Units from "@thomasfosterau/effect-biz/catalogue/Units";
import * as BillsOfMaterials from "@thomasfosterau/effect-biz/manufacturing/BillsOfMaterials";
import * as Routings from "@thomasfosterau/effect-biz/manufacturing/Routings";
import * as WorkCentres from "@thomasfosterau/effect-biz/manufacturing/WorkCentres";
import * as Array from "effect/Array";
import type { LookUp } from "../../LookUp.js";

/** Looks up what a product is made from, and makes its configurations: their variants, bills and routings. */
export const configuratorLookUp: LookUp = {
  name: "configurator.configure",
  actions: [
    ...Array.map(["read", "list", "update"] as const, (verb) => Products.actions.action(verb)),
    Units.actions.action("list"),
    Pricing.actions.action("quote"),
    ...Array.map(["read", "create", "activate", "retire"] as const, (verb) =>
      BillsOfMaterials.actions.action(verb),
    ),
    ...Array.map(["read", "create", "activate", "retire"] as const, (verb) =>
      Routings.actions.action(verb),
    ),
    WorkCentres.actions.action("read"),
  ],
};
