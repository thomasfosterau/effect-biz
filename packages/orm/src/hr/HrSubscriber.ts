/**
 * The subscribers that keep employees in step with their parties, and
 * checklists with employees. A host gives them to its `Dispatcher`.
 *
 * @module
 */

import type * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import { partiesAs } from "../party/internal/reading.js";
import { hrLookUp } from "./internal/lookUp.js";
import * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import type * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import type * as ChecklistTemplate from "@thomasfosterau/effect-biz/hr/ChecklistTemplate";
import * as EmployeeEvent from "@thomasfosterau/effect-biz/hr/EmployeeEvent";
import type * as Id from "@thomasfosterau/effect-biz/Id";
import * as PartyEvent from "@thomasfosterau/effect-biz/party/PartyEvent";
import { everyPage, fieldsOf } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { checklists } from "./internal/checklists.js";
import { HrStores } from "./internal/stores.js";

/**
 * Moves the employees of parties that were merged (`party.merged`) to the
 * party that has replaced them. An archived employee stays as it is.
 *
 * Where both were employed by one company at once, the person then has two
 * employments there: end or archive the one that is not theirs.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as HrSubscriber from "@thomasfosterau/effect-biz-orm/hr/HrSubscriber";
 *
 * // Give it to the host's `Dispatcher` with the others.
 * console.log(Effect.isEffect(HrSubscriber.repointMerged)); // true
 * ```
 */
export const repointMerged: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<Layer.Services<typeof HrStores.layer>> | Parties.Parties
> = Subscriber.make(
  "hr.repoint-merged-parties",
  [PartyEvent.Merged],
  ({ payload: { partyId, mergedIds } }) =>
    Effect.gen(function* () {
      const { employees } = yield* HrStores;
      const parties = yield* partiesAs(hrLookUp);
      const { id: survivorId } = yield* parties.get(partyId);
      yield* Effect.forEach(
        yield* everyPage((page) => employees.find({ in: { partyId: mergedIds } }, page)),
        (each) =>
          employees.update(new Employee.Employee({ ...fieldsOf(each), partyId: survivorId })),
        { concurrency: 1, discard: true },
      );
    }),
).pipe(HrStores.provide);

/** The kind of checklist that an event starts, if any. */
const startedBy = (type: string): Option.Option<ChecklistTemplate.Kind> => {
  if (type === EmployeeEvent.Hired.type) return Option.some("onboarding");
  return type === EmployeeEvent.Terminated.type ? Option.some("offboarding") : Option.none();
};

/**
 * Starts the checklists of somebody who was hired or is to leave, from every
 * template that is for where they then are. It moves the open ones when the
 * first or last day does, and cancels them when the leaving is off or the
 * employee was archived.
 *
 * It goes by what the employee is when it runs, so events that come late do
 * no harm.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as HrSubscriber from "@thomasfosterau/effect-biz-orm/hr/HrSubscriber";
 *
 * // Give it to the host's `Dispatcher` with the others.
 * console.log(Effect.isEffect(HrSubscriber.followEmployees)); // true
 * ```
 */
export const followEmployees: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<
    | Layer.Services<typeof HrStores.layer>
    | Company.CompanyRepository
    | EventRecorder.EventRecorder
    | Id.IdGenerator
  >
> = Subscriber.make(
  "hr.follow-employees",
  [
    EmployeeEvent.Hired,
    EmployeeEvent.Updated,
    EmployeeEvent.Terminated,
    EmployeeEvent.Reinstated,
    EmployeeEvent.Archived,
  ],
  ({ type, payload: { employeeId } }) =>
    Effect.flatMap(checklists, ({ follow }) => follow(employeeId, startedBy(type))),
).pipe(HrStores.provide);
