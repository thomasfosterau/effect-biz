/** What this module reads of others. */

import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type { LookUp } from "../../LookUp.js";

/** Reads whom it pays. */
export const payablesLookUp: LookUp = {
  name: "payables.look-up",
  actions: [Parties.actions.action("read")],
};
