/** What `PersonalRecords` does, over the stores. */

import * as PersonalRecord from "@thomasfosterau/effect-biz/hr/PersonalRecord";
import * as PersonalRecordEvent from "@thomasfosterau/effect-biz/hr/PersonalRecordEvent";
import type * as PersonalRecords from "@thomasfosterau/effect-biz/hr/PersonalRecords";
import { happened } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import { changing } from "./changing.js";
import { ofEmployees } from "./ofEmployees.js";

const blank = { dateOfBirth: Option.none(), emergencyContacts: [] };

/** What `PersonalRecords` calls. */
export const personalRecords = Effect.map(changing, (stores): PersonalRecords.Implementation => {
  const records = ofEmployees(PersonalRecord.ENTITY, stores.personalRecords, stores);

  return {
    get: records.get,
    set: (id, input, version) =>
      stores.command(
        Effect.gen(function* () {
          const { employee, stored } = yield* records.load(id, version);
          const before = Option.getOrElse(stored, () => blank);
          const next = new PersonalRecord.PersonalRecord({
            id,
            companyId: employee.companyId,
            dateOfBirth: input.dateOfBirth ?? before.dateOfBirth,
            emergencyContacts: input.emergencyContacts ?? before.emergencyContacts,
            audit: yield* records.auditOf(stored),
          });
          const changed = Array.filter(
            PersonalRecordEvent.ChangedField.literals,
            (field) => !Equal.equals(before[field], next[field]),
          );
          return yield* records.save(stored, {
            next,
            events: [happened(PersonalRecordEvent.Updated, { employeeId: id, changed })],
          });
        }),
      ),
  };
});
