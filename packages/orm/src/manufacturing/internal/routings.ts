/** What `Routings` does, over its store. */

import { productsOf, unitsIn } from "@thomasfosterau/effect-biz/catalogue/ProviderInternal";
import * as ProductRepository from "@thomasfosterau/effect-biz/catalogue/ProductRepository";
import * as UnitRepository from "@thomasfosterau/effect-biz/catalogue/UnitRepository";
import * as Company from "@thomasfosterau/effect-biz/Company";
import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import type * as Country from "@thomasfosterau/effect-biz/Country";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as HolidayCalendar from "@thomasfosterau/effect-biz/HolidayCalendar";
import * as Id from "@thomasfosterau/effect-biz/Id";
import type * as LeadTime from "@thomasfosterau/effect-biz/manufacturing/LeadTime";
import {
  RoutingRules,
  Scheduling,
} from "@thomasfosterau/effect-biz/manufacturing/ProviderInternal";
import * as Routing from "@thomasfosterau/effect-biz/manufacturing/Routing";
import * as RoutingEvent from "@thomasfosterau/effect-biz/manufacturing/RoutingEvent";
import type * as Routings from "@thomasfosterau/effect-biz/manufacturing/Routings";
import type * as WorkCentre from "@thomasfosterau/effect-biz/manufacturing/WorkCentre";
import { todayAt } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Cache from "effect/Cache";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { reading, revisions } from "./revisions.js";
import { routingStore, workCentreStore } from "./stores.js";

const dependencies = Effect.all(
  {
    repository: routingStore,
    centres: workCentreStore,
    products: ProductRepository.ProductRepository,
    units: UnitRepository.UnitRepository,
    companies: Company.CompanyRepository,
    recorder: EventRecorder.EventRecorder,
    registry: Extension.ExtensionRegistry,
    unitOfWork: UnitOfWork.UnitOfWork,
    ids: Id.IdGenerator,
    calendars: HolidayCalendar.HolidayCalendars,
  },
  { concurrency: 1 },
);

/** A day that a calendar is asked about. */
interface AskedDay {
  readonly day: CalendarDate.CalendarDate;
  readonly subdivision: Option.Option<string>;
}

const operationsOf = (operations: Routing.Operations): ReadonlyArray<Routing.Operation> =>
  Array.map(operations, ({ instructions, ...operation }) => ({
    setupMinutes: Decimal.zero,
    runMinutes: Decimal.zero,
    queueMinutes: Decimal.zero,
    moveMinutes: Decimal.zero,
    ...operation,
    instructions: Option.fromUndefinedOr(instructions),
  }));

const serviceOf = ({
  repository,
  centres,
  products,
  units,
  registry,
  ids,
  calendars,
  ...tools
}: Effect.Success<typeof dependencies>): Routings.Implementation => {
  const { draft, redraft, ...lifecycle } = revisions({
    ...tools,
    entity: Routing.ENTITY,
    repository,
    products,
    nextId: Effect.provideService(Id.generate(Routing.RoutingId), Id.IdGenerator, ids),
    decide: RoutingRules.routingDecisions,
    events: RoutingEvent,
    payloadOf: RoutingEvent.payloadOf,
    verify: Effect.fnUntraced(function* (routing: Routing.Routing) {
      const found = yield* productsOf(products, [routing.variantId]);
      const used = yield* centres.getMany(RoutingRules.centresOf(routing));
      yield* Effect.fromResult(
        RoutingRules.checkRouting(routing, found, yield* unitsIn(units), used),
      );
    }),
  });

  const { sought } = reading(Routing.ENTITY, repository);

  /** Which days a country works, each asked of the host once. */
  const workedIn = (country: Country.CountryCode): Effect.Effect<Scheduling.IsWorked> =>
    Effect.map(
      Cache.make({
        capacity: 10_000,
        lookup: ({ day, subdivision }: AskedDay) =>
          calendars.isWorkingDay(day, {
            country,
            ...(Option.isSome(subdivision) && { subdivision: subdivision.value }),
          }),
      }),
      (days) => (day, subdivision) => Cache.get(days, { day, subdivision }),
    );

  /** Reads all that says when the work of these jobs is done, in the current company. */
  const planning = Effect.fnUntraced(function* (
    jobs: ReadonlyArray<LeadTime.Job>,
    alsoCentres: ReadonlyArray<WorkCentre.WorkCentreId> = [],
  ) {
    const company = yield* tools.companies.get(yield* Tenancy.currentCompany);
    const today = yield* todayAt(company);
    const questionOf = ({ variantId, routingId, from, due }: LeadTime.Job) => ({
      id: Option.fromUndefinedOr(routingId),
      variantId,
      on: due ?? from ?? today,
    });
    const questions = Array.map(jobs, questionOf);
    const answer = yield* sought(company.id, questions, RoutingRules.unrouted);
    const found = yield* Effect.fromResult(Result.all(Array.map(questions, answer)));
    const catalogue = {
      products: yield* productsOf(
        products,
        Array.dedupe(Array.map(jobs, ({ variantId }) => variantId)),
      ),
      units: yield* unitsIn(units),
    };
    const used = yield* centres.getMany(
      Array.dedupe([...alsoCentres, ...Array.flatMap(found, RoutingRules.centresOf)]),
    );
    const known = RoutingRules.centresById(
      Array.filter(used, ({ companyId }) => companyId === company.id),
    );
    const isWorked = yield* workedIn(company.country);
    /** When the work of one of them is done. */
    const schedule = Effect.fnUntraced(function* (job: LeadTime.Job) {
      const question = questionOf(job);
      const routing = yield* Effect.fromResult(answer(question));
      const times = yield* Effect.fromResult(
        RoutingRules.timesMade(catalogue, routing, job.quantity),
      );
      return yield* Scheduling.schedule(
        { routing, times, day: question.on, direction: job.due === undefined ? 1 : -1 },
        known,
        isWorked,
      );
    });

    return { routings: found, centres: known, isWorked, schedule };
  });

  return {
    create: ({ variantId, quantity, operations = [], note, extensions = {} }) =>
      draft(variantId, (fresh) =>
        Effect.map(
          registry.validate(Routing.ENTITY, extensions),
          (checked) =>
            new Routing.Routing({
              ...fresh,
              quantity,
              operations: operationsOf(operations),
              note: Option.fromUndefinedOr(note),
              extensions: checked,
            }),
        ),
      ),
    get: (id) => repository.get(id),
    find: Effect.fnUntraced(function* (query, request) {
      yield* registry.checkConditions(Routing.ENTITY, query.extensions);
      return yield* repository.find(query, request);
    }),
    update: (id, { operations, extensions = {}, ...changes }, version) =>
      redraft(
        id,
        (current) =>
          Effect.map(registry.validate(Routing.ENTITY, extensions), (added) => ({
            ...changes,
            ...(operations !== undefined && { operations: operationsOf(operations) }),
            extensions: { ...current.extensions, ...added },
          })),
        version,
      ),
    ...lifecycle,
    leadTime: Effect.fnUntraced(function* (job) {
      const { schedule } = yield* planning([job]);
      const scheduled = yield* schedule(job);

      return Scheduling.leadTimeOf(scheduled);
    }),
    load: Effect.fnUntraced(function* ({ jobs, from, until, workCentreIds }) {
      const plan = yield* planning(jobs, workCentreIds);
      const asked = workCentreIds ?? Array.flatMap(plan.routings, RoutingRules.centresOf);
      const wanted = yield* Effect.fromResult(
        Result.all(Array.map(Array.dedupe(asked), (id) => RoutingRules.centreIn(plan.centres, id))),
      );
      const scheduled = yield* Effect.forEach(jobs, plan.schedule, { concurrency: 1 });

      return yield* Scheduling.loadOf({ from, until }, scheduled, wanted, plan.isWorked);
    }),
  };
};

/** What `Routings` calls. */
export const routings = Effect.map(dependencies, serviceOf);
