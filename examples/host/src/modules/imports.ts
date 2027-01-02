import * as ImportJobEvent from "@thomasfosterau/effect-biz/imports/ImportJobEvent";
import * as ImportJobs from "@thomasfosterau/effect-biz/imports/ImportJobs";
import * as ImportMappingEvent from "@thomasfosterau/effect-biz/imports/ImportMappingEvent";
import * as ImportMappings from "@thomasfosterau/effect-biz/imports/ImportMappings";
import * as ImportReferences from "@thomasfosterau/effect-biz/imports/ImportReferences";
import * as Array from "effect/Array";
import * as Module from "./Module.ts";

export const imports = Module.make({
  // For admins: a file is saved row by row, as whoever commits it.
  catalogues: [ImportJobs.actions, ImportMappings.actions, ImportReferences.actions],
  trail: Array.flatten([ImportJobEvent.auditTrail, ImportMappingEvent.auditTrail]),
});
