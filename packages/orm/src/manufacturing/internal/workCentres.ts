/** What `WorkCentres` does, over its store. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import { RoutingRules } from "@thomasfosterau/effect-biz/manufacturing/ProviderInternal";
import * as WorkCentre from "@thomasfosterau/effect-biz/manufacturing/WorkCentre";
import * as WorkCentreEvent from "@thomasfosterau/effect-biz/manufacturing/WorkCentreEvent";
import type * as WorkCentres from "@thomasfosterau/effect-biz/manufacturing/WorkCentres";
import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
import {
  lifecycle,
  lifecycleTools,
  patched,
  refuseIf,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { workCentreStore } from "./stores.js";

const dependencies = Effect.all(
  {
    repository: workCentreStore,
    companies: Company.CompanyRepository,
    registry: Extension.ExtensionRegistry,
    tools: lifecycleTools,
  },
  { concurrency: 1 },
);

const asRouted = new Percentage.Percentage({ value: Decimal.make("100") });

const serviceOf = ({
  repository,
  companies,
  registry,
  tools,
}: Effect.Success<typeof dependencies>): WorkCentres.Implementation => {
  const { transact, insert, change, generate, get, archive, restore } = lifecycle(tools, {
    entity: WorkCentre.ENTITY,
    repository,
    events: WorkCentreEvent,
    payload: WorkCentreEvent.payloadOf,
  });
  /** Runs a command on a stored work centre for the company whose it is. */
  const forCompanyOf = <A, E, R>(id: WorkCentre.WorkCentreId, command: Effect.Effect<A, E, R>) =>
    Effect.flatMap(get(id), ({ companyId }) => Tenancy.withCompany(command, companyId));

  return {
    get,
    find: Effect.fnUntraced(function* (query, request) {
      yield* registry.checkConditions(WorkCentre.ENTITY, query.extensions);
      return yield* repository.find(query, request);
    }),
    create: Effect.fnUntraced(function* (input) {
      const id = yield* generate(WorkCentre.WorkCentreId);
      const companyId = yield* Tenancy.currentCompany;
      return yield* transact(
        Effect.gen(function* () {
          const company = yield* companies.get(companyId);
          const { items } = yield* repository.find(
            { eq: { companyId }, named: input.code, archived: "include" },
            { limit: 1 },
          );
          yield* refuseIf(
            Array.isReadonlyArrayNonEmpty(items),
            () => new BizError.AlreadyExists({ entity: WorkCentre.ENTITY, key: input.code }),
          );
          return yield* insert(
            new WorkCentre.WorkCentre({
              id,
              companyId,
              code: input.code,
              name: input.name,
              hoursPerDay: input.hoursPerDay,
              stations: input.stations ?? 1,
              efficiency: input.efficiency ?? asRouted,
              subdivision: Option.fromUndefinedOr(input.subdivision),
              rates: yield* Effect.fromResult(RoutingRules.ratesWith(company, input.rates ?? {})),
              extensions: yield* registry.validate(WorkCentre.ENTITY, input.extensions ?? {}),
              audit: yield* Audit.created,
            }),
          );
        }),
      );
    }),
    update: (id, { rates, extensions, ...input }, version) =>
      forCompanyOf(
        id,
        change(id, Option.fromUndefinedOr(version), (current) =>
          Effect.gen(function* () {
            const company = yield* companies.get(current.companyId);
            const added = yield* registry.validate(WorkCentre.ENTITY, extensions ?? {});
            const asked = yield* Effect.fromResult(
              RoutingRules.ratesWith(company, rates ?? {}, current.rates),
            );

            return new WorkCentre.WorkCentre({
              ...patched(current, input),
              rates: asked,
              extensions: { ...current.extensions, ...added },
            });
          }),
        ),
      ),
    archive: (id, version) => forCompanyOf(id, archive(id, version)),
    restore: (id, version) => forCompanyOf(id, restore(id, version)),
  };
};

/** What `WorkCentres` calls. */
export const workCentres = Effect.map(dependencies, serviceOf);
