import * as Acquisitions from "@thomasfosterau/effect-biz-orm/assets/Acquisitions";
import * as AssetStorage from "@thomasfosterau/effect-biz-orm/assets/Assets";
import * as Asset from "@thomasfosterau/effect-biz/assets/Asset";
import * as AssetEvent from "@thomasfosterau/effect-biz/assets/AssetEvent";
import * as Assets from "@thomasfosterau/effect-biz/assets/Assets";
import * as Array from "effect/Array";
import * as Module from "./Module.ts";

export const assets = Module.make({
  catalogues: [Assets.actions],
  // They keep the register. Taking an asset off it, and what changes costs, is for admins.
  staff: Array.map(
    ["create", "read", "list", "update", "set-status", "transfer"] as const,
    (verb) => Assets.actions.action(verb),
  ),
  systems: [AssetStorage.lookUp, Acquisitions.lookUp],
  trail: AssetEvent.auditTrail,
  numbered: [[Asset.documentType, "A-{#}"]],
});
