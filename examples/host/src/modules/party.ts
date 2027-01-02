import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as PartyEvent from "@thomasfosterau/effect-biz/party/PartyEvent";
import * as ProfileEvent from "@thomasfosterau/effect-biz/party/ProfileEvent";
import * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import * as Array from "effect/Array";
import * as Module from "./Module.ts";

/** What staff do every day. */
const daily = [Parties.actions, Profiles.customerActions, Profiles.supplierActions];

export const party = Module.make({
  catalogues: daily,
  staff: Module.every(daily),
  trail: Array.flatten([PartyEvent.auditTrail, ProfileEvent.auditTrail]),
});
