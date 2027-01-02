/** What this module reads of others. */

import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import type { LookUp } from "../../LookUp.js";

/** Reads whom its prices and terms are for. */
export const catalogueLookUp: LookUp = {
  name: "catalogue.look-up",
  actions: [Parties.actions.action("read"), Profiles.customerActions.action("read")],
};
