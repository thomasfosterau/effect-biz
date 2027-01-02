/** What this module reads of others. */

import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type { LookUp } from "../../LookUp.js";

/** Reads who its employees are. */
export const hrLookUp: LookUp = {
  name: "hr.look-up",
  actions: [Parties.actions.action("read"), Parties.actions.action("list")],
};
