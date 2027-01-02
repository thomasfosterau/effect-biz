/** What `TaxNumbers` does, over the stores and the host's store of secrets. */

import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as TaxNumber from "@thomasfosterau/effect-biz/hr/TaxNumber";
import * as TaxNumberEvent from "@thomasfosterau/effect-biz/hr/TaxNumberEvent";
import type * as TaxNumbers from "@thomasfosterau/effect-biz/hr/TaxNumbers";
import * as Identifier from "@thomasfosterau/effect-biz/Identifier";
import { happened } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as SecretStore from "@thomasfosterau/effect-biz/SecretStore";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { keptSecrets } from "../../internal/keptSecrets.js";
import { changing } from "./changing.js";
import { ofEmployees } from "./ofEmployees.js";

const referenceOf = (stored: Option.Option<TaxNumber.TaxNumber>) =>
  Option.map(
    Option.flatMap(stored, ({ held }) => held),
    ({ reference }) => reference,
  );

/** What `TaxNumbers` calls. */
export const taxNumbers = Effect.map(
  Effect.all(
    {
      stores: changing,
      secrets: SecretStore.SecretStore,
      schemes: Identifier.IdentifierSchemes,
    },
    { concurrency: 1 },
  ),
  ({ stores, secrets, schemes }): TaxNumbers.Implementation => {
    const kept = keptSecrets("A tax number", secrets, stores.tools.ids);
    const records = ofEmployees(TaxNumber.ENTITY, stores.taxNumbers, stores);

    /** Says where the number is now; also gives where it was. */
    const hold = (
      id: Employee.EmployeeId,
      version: Option.Option<number>,
      held: Option.Option<TaxNumber.Held>,
    ) =>
      stores.command(
        Effect.gen(function* () {
          const { employee, stored } = yield* records.load(id, Option.getOrUndefined(version));
          const next = new TaxNumber.TaxNumber({
            id,
            companyId: employee.companyId,
            held,
            audit: yield* records.auditOf(stored),
          });
          const event = Option.isSome(held) ? TaxNumberEvent.Set : TaxNumberEvent.Removed;
          const saved = yield* records.save(stored, {
            next,
            events: [happened(event, { employeeId: id })],
          });

          return { saved, replaced: referenceOf(stored) };
        }),
      );

    /** The number as its scheme writes it, for an employee that there is. */
    const accepted = Effect.fnUntraced(function* (
      id: Employee.EmployeeId,
      { scheme, value }: TaxNumber.SetInput,
      version?: number,
    ) {
      const number = yield* Effect.fromResult(
        schemes.parse(new Identifier.Identifier({ scheme, value: Redacted.value(value) })),
      );
      yield* records.load(id, version);

      return Redacted.make(number.value);
    });

    return {
      get: records.get,
      check: (id, input) => Effect.asVoid(accepted(id, input)),
      reveal: Effect.fnUntraced(function* (id) {
        const missing = () => new BizError.NotFound({ entity: TaxNumber.ENTITY, id });
        const reference = yield* Effect.fromOption(referenceOf(yield* records.get(id)), missing);

        return yield* Effect.flatMap(secrets.get(reference), Effect.fromOption(missing));
      }),
      set: Effect.fnUntraced(function* (id, input, version) {
        const number = yield* accepted(id, input, version);
        const { saved, replaced } = yield* kept.keep(number, (reference) =>
          hold(
            id,
            Option.fromUndefinedOr(version),
            Option.some({ scheme: input.scheme, reference }),
          ),
        );
        yield* kept.drop(Option.toArray(replaced));

        return saved;
      }),
      // The number goes first: where the rest then fails, removing it again finishes.
      remove: Effect.fnUntraced(function* (id, version) {
        const { stored } = yield* records.load(id, version);
        const { audit } = yield* Effect.fromOption(
          stored,
          () => new BizError.NotFound({ entity: TaxNumber.ENTITY, id }),
        );
        yield* Effect.forEach(Option.toArray(referenceOf(stored)), secrets.delete, {
          concurrency: 1,
          discard: true,
        });
        const { saved } = yield* hold(id, Option.some(audit.version), Option.none());

        return saved;
      }),
    };
  },
);
