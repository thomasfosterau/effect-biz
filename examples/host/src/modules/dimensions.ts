import * as DocumentLink from "@thomasfosterau/effect-biz-orm/dimensions/DocumentLink";
import * as DimensionDefaultsEvent from "@thomasfosterau/effect-biz/dimensions/DefaultsEvent";
import * as DimensionDefaults from "@thomasfosterau/effect-biz/dimensions/DimensionDefaults";
import * as DimensionEvent from "@thomasfosterau/effect-biz/dimensions/DimensionEvent";
import * as DimensionSettings from "@thomasfosterau/effect-biz/dimensions/DimensionSettings";
import * as DimensionValueEvent from "@thomasfosterau/effect-biz/dimensions/DimensionValueEvent";
import * as DimensionValues from "@thomasfosterau/effect-biz/dimensions/DimensionValues";
import * as Dimensions from "@thomasfosterau/effect-biz/dimensions/Dimensions";
import * as DimensionSettingsEvent from "@thomasfosterau/effect-biz/dimensions/SettingsEvent";
import * as Array from "effect/Array";
import * as Module from "./Module.ts";

export const dimensions = Module.make({
  catalogues: [
    Dimensions.actions,
    DimensionValues.actions,
    DimensionSettings.actions,
    DimensionDefaults.actions,
  ],
  // What settles documents' lines, whoever commits to them.
  systems: [DocumentLink.lookUp],
  staff: [
    Dimensions.actions.action("read"),
    Dimensions.actions.action("list"),
    DimensionValues.actions.action("read"),
    DimensionValues.actions.action("list"),
    DimensionSettings.actions.action("read"),
    DimensionDefaults.actions.action("read"),
  ],
  trail: Array.flatten([
    DimensionEvent.auditTrail,
    DimensionValueEvent.auditTrail,
    DimensionSettingsEvent.auditTrail,
    DimensionDefaultsEvent.auditTrail,
  ]),
});
