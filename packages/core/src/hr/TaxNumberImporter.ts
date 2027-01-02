/**
 * Brings employees' tax numbers in from a file, for a host that keeps them.
 *
 * See {@link taxNumbers} for an example.
 *
 * @module
 */

import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Encryption from "../Encryption.js";
import * as Importer from "../imports/Importer.js";
import * as Employee from "./Employee.js";
import * as EmployeeImporter from "./EmployeeImporter.js";
import * as TaxNumber from "./TaxNumber.js";
import * as TaxNumbers from "./TaxNumbers.js";

/** What {@link taxNumbers} is known by. */
export const NAME = "hr.tax-numbers";

const Row = Schema.Struct({
  employee: Schema.NonEmptyString,
  value: TaxNumber.Value,
  scheme: Schema.optionalKey(TaxNumber.SetInput.fields.scheme),
});

/**
 * The tax numbers of the current company's employees, each under the
 * `employee`'s number: the `value`, and its `scheme` where it is another than
 * the one given here.
 *
 * Each goes through `TaxNumbers` to the host's store of secrets, and nowhere
 * else. The file is encrypted while the import waits, and a row is saved
 * again each time it is brought in, as nothing is kept to tell whether it
 * changed. It takes `tax-number:set`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as TaxNumberImporter from "@thomasfosterau/effect-biz/hr/TaxNumberImporter";
 *
 * // Give it to `Importer.layer`, beside `EmployeeImporter.employees` and what that names.
 * console.log(Effect.isEffect(TaxNumberImporter.taxNumbers({ scheme: "AU.TFN" }))); // true
 * ```
 */
export const taxNumbers = (options: {
  /** The scheme of a number that says none. */
  readonly scheme: string;
}): Effect.Effect<Importer.Importer, never, TaxNumbers.TaxNumbers | Encryption.Encryption> =>
  Effect.flatMap(Encryption.Encryption, (encryption) => {
    const inputOf = ({ value, scheme = options.scheme }: typeof Row.Type) => ({ scheme, value });
    const set = (id: Employee.EmployeeId, row: typeof Row.Type) =>
      Effect.as(
        TaxNumbers.TaxNumbers.use((service) => service.set(id, inputOf(row))),
        id,
      );

    return Importer.make({
      name: NAME,
      entity: TaxNumber.ENTITY,
      id: Employee.EmployeeId,
      scope: "company",
      row: Row,
      key: ["employee"],
      references: Schema.Struct({
        employee: Importer.requiredReference(EmployeeImporter.NAME, Employee.EmployeeId),
      }),
      secrets: { fields: ["value"], encryption },
      // The store of secrets is in no unit of work.
      ownCommits: "all",
      create: (row, { employee }) => set(employee, row),
      update: set,
      check: (row, { employee }) =>
        TaxNumbers.TaxNumbers.use((service) => service.check(employee, inputOf(row))),
    });
  });
