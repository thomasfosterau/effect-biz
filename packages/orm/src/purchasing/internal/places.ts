/** Where goods go, as what a line or its document is about. */

import type * as Document from "@thomasfosterau/effect-biz/purchasing/Document";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import { about } from "../../internal/settling.js";

/** The warehouse of a destination, when it is one. */
export const aboutWarehouse = (deliverTo: Option.Option<Document.Destination>) =>
  about(
    "Warehouse",
    Option.flatMap(deliverTo, (to) =>
      Predicate.isTagged(to, "Warehouse") ? Option.some(to.warehouseId) : Option.none(),
    ),
  );
