import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import * as SalesTax from "@thomasfosterau/effect-biz/tax/SalesTax";
import * as TaxSettingsEvent from "@thomasfosterau/effect-biz/tax/SettingsEvent";
import * as TaxAccounts from "@thomasfosterau/effect-biz/tax/TaxAccounts";
import * as TaxCodeEvent from "@thomasfosterau/effect-biz/tax/TaxCodeEvent";
import * as TaxCodes from "@thomasfosterau/effect-biz/tax/TaxCodes";
import * as TaxSettings from "@thomasfosterau/effect-biz/tax/TaxSettings";
import * as Array from "effect/Array";
import * as Module from "./Module.ts";

/** What working out tax reads. */
const reads = [
  TaxCodes.actions.action("read"),
  TaxCodes.actions.action("list"),
  TaxSettings.actions.action("read"),
];

export const tax = Module.make({
  catalogues: [TaxCodes.actions, TaxSettings.actions],
  staff: reads,
  // What shows the tax on quotations and orders.
  systems: [{ name: SalesTax.NAME, actions: [...reads, Profiles.customerActions.action("read")] }],
  trail: Array.flatten([TaxCodeEvent.auditTrail, TaxSettingsEvent.auditTrail]),
  accounts: [
    { code: "1300", name: "GST paid", kind: "asset", isControl: true },
    { code: "2300", name: "GST collected", kind: "liability", isControl: true },
  ],
  mapped: [
    [TaxAccounts.purposes.collected, "2300"],
    [TaxAccounts.purposes.paid, "1300"],
  ],
});
