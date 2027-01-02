import * as RateEntries from "@thomasfosterau/effect-biz/exchange-rates/RateEntries";
import * as RateEntryEvent from "@thomasfosterau/effect-biz/exchange-rates/RateEntryEvent";
import * as Module from "./Module.ts";

export const exchangeRates = Module.make({
  catalogues: [RateEntries.actions],
  staff: RateEntries.actions.ids,
  trail: RateEntryEvent.auditTrail,
});
