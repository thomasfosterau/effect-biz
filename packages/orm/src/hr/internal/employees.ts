/** What `Employees` does, over the stores. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as EmployeeEvent from "@thomasfosterau/effect-biz/hr/EmployeeEvent";
import type * as Employees from "@thomasfosterau/effect-biz/hr/Employees";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import {
  documents,
  everyPage,
  fieldsOf,
  happened,
  patched,
  refuseIf,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import { changing, forCompanyOf, violation } from "./changing.js";

const ROLE = "employee";

const given = Option.fromUndefinedOr;

const changeable = EmployeeEvent.ChangedField.literals;

/** The fields in which an employee is not as they were. */
const changedFrom = (current: Employee.Employee, next: Employee.Employee) =>
  Array.filter(changeable, (field) => !Equal.equals(current[field], next[field]));

const withFields = (current: Employee.Employee, changes: Partial<Employee.Employee>) =>
  new Employee.Employee({ ...fieldsOf(current), ...changes });

/** What `Employees` calls. */
export const employees = Effect.map(
  Effect.all(
    { stores: changing, parties: Parties.Parties, numbers: NumberSequence.NumberSequences },
    { concurrency: 1 },
  ),
  ({ stores, parties, numbers }): Employees.Implementation => {
    const { employees: repository, command, chart, colleague, tools } = stores;
    const store = documents(Employee.ENTITY, repository, tools.recorder);
    const department = stores.activeDepartment("departmentId");
    const position = stores.activePosition("positionId");

    /** Refuses an employment on a day that the person works for the company on already. */
    const checkTerm = (
      term: Pick<Employee.Employee, "id" | "companyId" | "partyId" | "startsOn" | "endsOn">,
    ) =>
      Effect.gen(function* () {
        yield* refuseIf(
          Option.exists(term.endsOn, (end) => end < term.startsOn),
          () => BizError.invalid(["endsOn"], "The last day is before the first"),
        );
        const others = yield* everyPage((page) =>
          repository.find(
            { eq: { companyId: term.companyId, partyId: term.partyId }, archived: "include" },
            page,
          ),
        );
        yield* refuseIf(
          Array.some(others, (other) => other.id !== term.id && Employee.overlaps(other, term)),
          () => violation("already-employed", "They work for the company on one of those days"),
        );
      });

    /** Where somebody goes, once it is known that they can. */
    const placed = Effect.fnUntraced(function* (
      id: Employee.EmployeeId,
      companyId: Tenancy.CompanyId,
      input: Employee.AssignInput,
    ) {
      const held = yield* position(companyId, input.positionId ?? Option.none());
      yield* department(companyId, input.departmentId ?? Option.none());
      const managerId = input.managerId ?? Option.none();
      yield* stores.checkManager(id, managerId);
      yield* colleague("managerId", managerId);
      const ofPosition = Option.flatMap(held, ({ departmentId }) => departmentId);

      return input.departmentId === undefined && Option.isSome(ofPosition)
        ? { ...input, departmentId: ofPosition }
        : input;
    });

    /** Decides on a stored employee, and records what happened unless nothing did. */
    const change = <E, R>(
      id: Employee.EmployeeId,
      version: Option.Option<number>,
      decide: (current: Employee.Employee) => Effect.Effect<Employee.Employee, E, R>,
    ) =>
      command(
        forCompanyOf(store.load(id, Option.getOrUndefined(version)), (current) =>
          Effect.gen(function* () {
            const next = yield* decide(current);
            const payload = EmployeeEvent.payloadOf(next);
            const [ends, ended] = [Option.isSome(next.endsOn), Option.isSome(current.endsOn)];
            const event = (() => {
              if (ends === ended) {
                const changed = changedFrom(current, next);
                return happened(EmployeeEvent.Updated, { ...payload, changed });
              }
              return happened(ends ? EmployeeEvent.Terminated : EmployeeEvent.Reinstated, payload);
            })();
            return yield* store.save(current, { next, events: [event] });
          }),
        ),
      );

    /** Gives an employment other days. */
    const changeTerm = (
      id: Employee.EmployeeId,
      version: Option.Option<number>,
      changes: Parameters<typeof withFields>[1],
    ) =>
      change(id, version, (current) => {
        const next = withFields(current, changes);
        return Effect.as(checkTerm(next), next);
      });

    const setArchived =
      (verb: "archive" | "restore") => (id: Employee.EmployeeId, version?: number) =>
        command(
          forCompanyOf(store.load(id, version), ({ audit }) =>
            Effect.gen(function* () {
              const stored = yield* repository[verb](id, audit.version);
              const event = verb === "archive" ? EmployeeEvent.Archived : EmployeeEvent.Restored;
              yield* store.record(stored, [happened(event, EmployeeEvent.payloadOf(stored))]);

              return stored;
            }),
          ),
        );

    return {
      hire: Effect.fnUntraced(function* (input) {
        const companyId = yield* Tenancy.currentCompany;
        const id = yield* Effect.provideService(
          Id.generate(Employee.EmployeeId),
          Id.IdGenerator,
          tools.ids,
        );
        return yield* command(
          Effect.gen(function* () {
            const person = yield* parties.get(input.partyId);
            yield* refuseIf(!Party.isPerson(person), () =>
              violation("employee-not-person", "Only a person is employed"),
            );
            const term = {
              id,
              companyId,
              partyId: person.id,
              startsOn: input.startsOn,
              endsOn: Option.none(),
            };
            yield* checkTerm(term);
            const place = yield* placed(id, companyId, input);
            const number = input.number ?? (yield* numbers.next(companyId, Employee.documentType));
            const { items: numbered } = yield* repository.find(
              { eq: { companyId, number }, archived: "include" },
              { limit: 1 },
            );
            yield* refuseIf(
              Array.isReadonlyArrayNonEmpty(numbered),
              () => new BizError.AlreadyExists({ entity: Employee.ENTITY, key: number }),
            );
            if (!person.roles.includes(ROLE)) yield* parties.addRole(person.id, ROLE);
            const next = new Employee.Employee({
              ...term,
              number,
              isOnLeave: false,
              workLocation: Option.fromUndefinedOr(input.workLocation),
              departmentId: place.departmentId ?? Option.none(),
              positionId: place.positionId ?? Option.none(),
              managerId: place.managerId ?? Option.none(),
              audit: yield* Audit.created,
            });
            return yield* store.insert({
              next,
              events: [happened(EmployeeEvent.Hired, EmployeeEvent.payloadOf(next))],
            });
          }),
        );
      }),
      update: (id, input, version) =>
        input.startsOn === undefined
          ? change(id, given(version), (current) =>
              Effect.succeed(new Employee.Employee(patched(current, input))),
            )
          : changeTerm(id, given(version), input),
      assign: (id, input, version) =>
        change(id, given(version), (current) =>
          Effect.map(
            placed(id, current.companyId, input),
            (place) => new Employee.Employee(patched(current, place)),
          ),
        ),
      terminate: (id, { endsOn }, version) =>
        changeTerm(id, given(version), { endsOn: Option.some(endsOn) }),
      reinstate: (id, version) => changeTerm(id, given(version), { endsOn: Option.none() }),
      managersOf: (id) => Effect.flatMap(repository.get(id), chart.managersOf),
      reportsOf: (id) => Effect.andThen(repository.get(id), chart.reportsOf(id)),
      archive: setArchived("archive"),
      restore: setArchived("restore"),
      get: (id) => repository.get(id),
      find: (query, request) => repository.find(query, request),
    };
  },
);
