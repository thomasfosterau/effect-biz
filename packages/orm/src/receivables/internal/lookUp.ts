/** What this module reads of others. */

import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type { LookUp } from "../../LookUp.js";

/** Reads who owes it. */
export const receivablesLookUp: LookUp = {
  name: "receivables.look-up",
  actions: [Parties.actions.action("read")],
};
