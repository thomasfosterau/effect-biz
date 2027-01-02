/** What `Routings` does, over its store. */

import { productsOf, unitsIn } from "@thomasfosterau/effect-biz/catalogue/ProviderInternal";
import * as ProductRepository from "@thomasfosterau/effect-biz/catalogue/ProductRepository";
import * as UnitRepository from "@thomasfosterau/effect-biz/catalogue/UnitRepository";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import { RoutingRules } from "@thomasfosterau/effect-biz/manufacturing/ProviderInternal";
import * as Routing from "@thomasfosterau/effect-biz/manufacturing/Routing";
import * as RoutingEvent from "@thomasfosterau/effect-biz/manufacturing/RoutingEvent";
import type * as Routings from "@thomasfosterau/effect-biz/manufacturing/Routings";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { revisions } from "./revisions.js";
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
  },
  { concurrency: 1 },
);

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
  };
};

/** What `Routings` calls. */
export const routings = Effect.map(dependencies, serviceOf);
