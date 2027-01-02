/** What this module reads of others. */

import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type { LookUp } from "../../LookUp.js";

/** Reads who asks for help. */
export const serviceLookUp: LookUp = {
  name: "service.look-up",
  actions: [Parties.actions.action("read"), Parties.actions.action("list")],
};
