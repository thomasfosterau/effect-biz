/** What this module reads of others. */

import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import type { LookUp } from "../../LookUp.js";

/** Reads whom it deals with. */
export const crmLookUp: LookUp = {
  name: "crm.look-up",
  actions: [
    Parties.actions.action("read"),
    Parties.actions.action("list"),
    Profiles.customerActions.action("list"),
  ],
};
