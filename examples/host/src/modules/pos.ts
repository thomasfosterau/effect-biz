import * as Pos from "@thomasfosterau/effect-biz-orm/pos/Pos";
import * as PosSubscriber from "@thomasfosterau/effect-biz-orm/pos/PosSubscriber";
import * as ExpirySettingsEvent from "@thomasfosterau/effect-biz/pos/ExpirySettingsEvent";
import * as RegisterEvent from "@thomasfosterau/effect-biz/pos/RegisterEvent";
import * as Registers from "@thomasfosterau/effect-biz/pos/Registers";
import * as ShiftEvent from "@thomasfosterau/effect-biz/pos/ShiftEvent";
import * as Shifts from "@thomasfosterau/effect-biz/pos/Shifts";
import * as StoredValueEvent from "@thomasfosterau/effect-biz/pos/StoredValueEvent";
import * as StoredValueExpiry from "@thomasfosterau/effect-biz/pos/StoredValueExpiry";
import * as StoredValues from "@thomasfosterau/effect-biz/pos/StoredValues";
import * as StoreEvent from "@thomasfosterau/effect-biz/pos/StoreEvent";
import * as Stores from "@thomasfosterau/effect-biz/pos/Stores";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Module from "./Module.ts";

export const pos = Module.make({
  catalogues: [
    Stores.actions,
    Registers.actions,
    Shifts.actions,
    StoredValues.actions,
    StoredValueExpiry.actions,
  ],
  staff: [
    ...Module.every([Shifts.actions]),
    // Setting up shops and their tills is for admins.
    ...Array.map(["read", "list"] as const, (verb) => Stores.actions.action(verb)),
    ...Array.map(["read", "list"] as const, (verb) => Registers.actions.action(verb)),
    // So is giving credit, and paying a card out: it makes money.
    ...Array.map(["issue", "read", "list", "look-up", "hold", "spend"] as const, (verb) =>
      StoredValues.actions.action(verb),
    ),
  ],
  systems: [Pos.lookUp],
  trail: [
    ...StoreEvent.auditTrail,
    ...RegisterEvent.auditTrail,
    ...ShiftEvent.auditTrail,
    ...StoredValueEvent.auditTrail,
    ...ExpirySettingsEvent.auditTrail,
  ],
  subscribers: Effect.all([PosSubscriber.repointMerged], { concurrency: 1 }),
});
