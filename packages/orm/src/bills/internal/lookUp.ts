/** What this module reads of others. */

import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type { LookUp } from "../../LookUp.js";

/** Reads whom it owes. */
export const billsLookUp: LookUp = {
  name: "bills.look-up",
  actions: [Parties.actions.action("read")],
};
