/** What `EmploymentContracts` does, over the stores. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as EmploymentContract from "@thomasfosterau/effect-biz/hr/EmploymentContract";
import * as EmploymentContractEvent from "@thomasfosterau/effect-biz/hr/EmploymentContractEvent";
import type * as EmploymentContracts from "@thomasfosterau/effect-biz/hr/EmploymentContracts";
import * as Id from "@thomasfosterau/effect-biz/Id";
import {
  documents,
  everyPage,
  happened,
  patched,
  refuseIf,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import { changing, forCompanyOf, violation } from "./changing.js";

const given = Option.fromUndefinedOr;

type Contract = EmploymentContract.EmploymentContract;

/** The first day for which another last day makes a difference. */
const firstChanged = (
  { startsOn, endsOn }: Contract,
  next: Contract["endsOn"],
): CalendarDate.CalendarDate =>
  Option.match(Array.head(Array.sort(Array.getSomes([endsOn, next]), O.String)), {
    onNone: () => startsOn,
    onSome: (end) => CalendarDate.addDays(end, 1),
  });

/** What `EmploymentContracts` calls. */
export const contracts = Effect.map(changing, (stores): EmploymentContracts.Implementation => {
  const { contracts: repository, employees, command, chart, tools } = stores;
  const store = documents(EmploymentContract.ENTITY, repository, tools.recorder);

  const newId = <I extends string>(schema: Id.IdSchema<Id.BrandKey<I>>) =>
    Effect.provideService(Id.generate(schema), Id.IdGenerator, tools.ids);

  /** The payload of an event that changed the terms from a day on. */
  const payloadSince = (
    { id, companyId, employeeId }: Pick<Contract, "id" | "companyId" | "employeeId">,
    from: CalendarDate.CalendarDate,
  ) =>
    Effect.map(chart.todayIn(companyId), (today) => ({
      contractId: id,
      employeeId,
      isBackdated: from < today,
    }));

  /** Refuses a contract that ends before it starts, or shares a day with another of the employee's. */
  const checkDays = Effect.fnUntraced(function* (
    contract: Pick<Contract, "id" | "employeeId" | "startsOn" | "endsOn">,
  ) {
    yield* refuseIf(
      Option.exists(contract.endsOn, (end) => end < contract.startsOn),
      () => BizError.invalid(["endsOn"], "The last day is before the first"),
    );
    const others = yield* everyPage((page) =>
      repository.find({ employeeIds: [contract.employeeId] }, page),
    );
    yield* refuseIf(
      Array.some(others, (other) => other.id !== contract.id && Employee.overlaps(other, contract)),
      () => violation("contract-overlap", "They have another contract on one of those days"),
    );
  });

  /** Runs a command on a stored contract, for its company. */
  const on = <A, E, R>(
    id: Contract["id"],
    version: Option.Option<number>,
    decide: (current: Contract) => Effect.Effect<A, E, R>,
  ) => command(forCompanyOf(store.load(id, Option.getOrUndefined(version)), decide));

  const changeEnd = (id: Contract["id"], endsOn: Contract["endsOn"], version?: number) =>
    on(id, given(version), (current) =>
      Effect.gen(function* () {
        const next = new EmploymentContract.EmploymentContract(patched(current, { endsOn }));
        yield* checkDays(next);
        const payload = yield* payloadSince(current, firstChanged(current, endsOn));
        const event = Option.isSome(endsOn)
          ? EmploymentContractEvent.Ended
          : EmploymentContractEvent.Reopened;
        return yield* store.save(current, { next, events: [happened(event, payload)] });
      }),
    );

  /** Archives or restores a contract, and with it the terms of every day that it covers. */
  const setArchived = (verb: "archive" | "restore", current: Contract) =>
    Effect.gen(function* () {
      const stored = yield* repository[verb](current.id, current.audit.version);
      const event =
        verb === "archive" ? EmploymentContractEvent.Archived : EmploymentContractEvent.Restored;
      yield* store.record(stored, [happened(event, yield* payloadSince(stored, stored.startsOn))]);

      return stored;
    });

  return {
    start: Effect.fnUntraced(function* ({ employeeId, startsOn, endsOn, terms }) {
      const id = yield* newId(EmploymentContract.EmploymentContractId);
      return yield* command(
        forCompanyOf(employees.get(employeeId), (employee) =>
          Effect.gen(function* () {
            yield* refuseIf(
              Audit.isArchived(employee) || !Employee.isEmployedOn(employee, startsOn),
              () =>
                violation(
                  "contract-outside-employment",
                  "The company does not employ them on its first day",
                ),
            );
            const next = new EmploymentContract.EmploymentContract({
              id,
              companyId: employee.companyId,
              employeeId,
              startsOn,
              endsOn: Option.fromUndefinedOr(endsOn),
              terms: {
                payCalendar: Option.none(),
                leaveProfile: Option.none(),
                retirementFund: Option.none(),
                probationEndsOn: Option.none(),
                notice: Option.none(),
                region: Option.none(),
                ...terms,
              },
              variations: [],
              audit: yield* Audit.created,
            });
            yield* checkDays(next);
            return yield* store.insert({
              next,
              events: [
                happened(EmploymentContractEvent.Started, yield* payloadSince(next, startsOn)),
              ],
            });
          }),
        ),
      );
    }),
    vary: Effect.fnUntraced(function* (id, { effectiveFrom, changes }, version) {
      const variationId = yield* newId(EmploymentContract.VariationId);
      return yield* on(id, given(version), (current) =>
        Effect.gen(function* () {
          yield* refuseIf(!Employee.isEmployedOn(current, effectiveFrom), () =>
            violation("contract-not-in-force", "The contract does not cover that day"),
          );
          const { next, changed } = EmploymentContract.varied(current, {
            id: variationId,
            effectiveFrom,
            changes,
          });
          const payload = yield* payloadSince(current, effectiveFrom);
          return yield* store.save(current, {
            next,
            events: [
              happened(EmploymentContractEvent.Varied, { ...payload, variationId, changed }),
            ],
          });
        }),
      );
    }),
    end: (id, { endsOn }, version) => changeEnd(id, Option.some(endsOn), version),
    reopen: (id, version) => changeEnd(id, Option.none(), version),
    archive: (id, version) => on(id, given(version), (current) => setArchived("archive", current)),
    restore: (id, version) =>
      on(id, given(version), (current) =>
        Effect.andThen(checkDays(current), setArchived("restore", current)),
      ),
    get: (id) => repository.get(id),
    find: (query, request) => repository.find(query, request),
    between: Effect.fnUntraced(function* ({ employeeIds, days }) {
      const found = yield* employees.getMany(employeeIds);
      const employed = HashMap.fromIterable(Array.map(found, (each) => [each.id, each] as const));
      const wanted = yield* Effect.forEach(
        Array.dedupe(employeeIds),
        (id) =>
          Effect.fromOption(
            HashMap.get(employed, id),
            () => new BizError.NotFound({ entity: Employee.ENTITY, id }),
          ),
        { concurrency: 1 },
      );
      const all = yield* everyPage((page) =>
        repository.find(
          { employeeIds: Array.map(wanted, ({ id }) => id), overlapping: days },
          page,
        ),
      );
      const byEmployee = Array.groupBy(
        Array.sortWith(all, ({ startsOn }): string => startsOn, O.String),
        ({ employeeId }) => employeeId,
      );

      return Array.flatMap(wanted, (employee) =>
        Array.flatMap(byEmployee[employee.id] ?? [], (contract) =>
          EmploymentContract.segmentsOf(contract, employee, days),
        ),
      );
    }),
  };
});
