/** What this module reads of others. */

import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import type { LookUp } from "../../LookUp.js";

/** Reads who owes it, and what they are in the company's accounts. */
export const receivablesLookUp: LookUp = {
  name: "receivables.look-up",
  actions: [Parties.actions.action("read"), Profiles.customerActions.action("read")],
};
