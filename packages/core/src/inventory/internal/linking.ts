/** What the links to sales and purchasing share: which warehouse a document of theirs means. */

import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Tenancy from "../../Tenancy.js";
import * as Location from "../Location.js";
import * as WarehouseRepository from "../WarehouseRepository.js";
import { rowsOf } from "./books.js";

/** The warehouse that some text names, if it is an id of one. */
export const warehouseNamed = (name: string): Option.Option<Location.WarehouseId> =>
  Schema.decodeOption(Location.WarehouseId)(name);

/**
 * What finds the warehouse a document ships from: the one it names, or the
 * company's only one. None, with a warning, when that does not say which.
 */
export const warehouseFinder = Effect.map(
  Effect.service(WarehouseRepository.WarehouseRepository),
  (warehouses) =>
    Effect.fnUntraced(function* (
      companyId: Tenancy.CompanyId,
      name: Option.Option<string>,
      documentId: string,
    ) {
      const rows = yield* rowsOf((page) => warehouses.find({ eq: { companyId } }, page));
      const found = Option.match(name, {
        onNone: () => (rows.length === 1 ? Arr.head(rows) : Option.none()),
        onSome: (id) => Arr.findFirst(rows, (each) => each.id === id),
      });
      if (Option.isNone(found)) {
        yield* Effect.logWarning("No warehouse of the company's is named by the document").pipe(
          Effect.annotateLogs({ documentId }),
        );
      }
      return Option.map(found, ({ id }) => id);
    }),
);
