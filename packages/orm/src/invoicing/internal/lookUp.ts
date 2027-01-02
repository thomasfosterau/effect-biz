/** What this module reads of others. */

import * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import * as PaymentTerms from "@thomasfosterau/effect-biz/payment-terms/PaymentTerms";
import * as TaxCodes from "@thomasfosterau/effect-biz/tax/TaxCodes";
import * as TaxSettings from "@thomasfosterau/effect-biz/tax/TaxSettings";
import type { LookUp } from "../../LookUp.js";

/** Reads who is invoiced and for what, and what its tax and its due days depend on. */
export const invoicingLookUp: LookUp = {
  name: "invoicing.work-out",
  actions: [
    Parties.actions.action("read"),
    Profiles.customerActions.action("read"),
    Products.actions.action("list"),
    PaymentTerms.actions.action("read"),
    TaxCodes.actions.action("read"),
    TaxCodes.actions.action("list"),
    TaxSettings.actions.action("read"),
  ],
};
