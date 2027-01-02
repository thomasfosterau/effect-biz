/** What this module reads of others. */

import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import type { LookUp } from "../../LookUp.js";

/** Reads who asks for help, and the customers' group that routes them. */
export const serviceLookUp: LookUp = {
  name: "service.look-up",
  actions: [
    Parties.actions.action("read"),
    Parties.actions.action("list"),
    Profiles.customerActions.action("read"),
  ],
};
