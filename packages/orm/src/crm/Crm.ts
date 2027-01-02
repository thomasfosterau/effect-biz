/**
 * The CRM kept in the host's database: Postgres, SQLite or Cloudflare D1. It
 * provides the services of `@thomasfosterau/effect-biz/crm`.
 *
 * {@link module} is the tables, for the host's `Migrator.run`, {@link layer}
 * the services over them, and {@link layerTimeline} what has happened with
 * each party.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import type { LookUp } from "../LookUp.js";
import { partiesAs } from "../party/internal/reading.js";
import { crmLookUp } from "./internal/lookUp.js";
import { mergedWith } from "../party/internal/reads.js";
import { activities } from "./internal/activities.js";
import { activitySource } from "./internal/activitySource.js";
import { consents } from "./internal/consents.js";
import { leads } from "./internal/leads.js";
import { opportunities } from "./internal/opportunities.js";
import { pipelines } from "./internal/pipelines.js";
import { segments } from "./internal/segments.js";
import { CrmStores, type WithoutCrm } from "./internal/stores.js";
import * as Internal from "./internal/tables.js";
import type * as Auth from "@thomasfosterau/effect-auth";
import * as Activities from "@thomasfosterau/effect-biz/crm/Activities";
import * as Consents from "@thomasfosterau/effect-biz/crm/Consents";
import * as Leads from "@thomasfosterau/effect-biz/crm/Leads";
import type * as LeadScoring from "@thomasfosterau/effect-biz/crm/LeadScoring";
import * as Opportunities from "@thomasfosterau/effect-biz/crm/Opportunities";
import * as Pipelines from "@thomasfosterau/effect-biz/crm/Pipelines";
import * as Segments from "@thomasfosterau/effect-biz/crm/Segments";
import * as Timeline from "@thomasfosterau/effect-biz/crm/Timeline";
import type * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import type * as Extension from "@thomasfosterau/effect-biz/Extension";
import type * as Id from "@thomasfosterau/effect-biz/Id";
import type * as LastOrders from "@thomasfosterau/effect-biz/party/LastOrders";
import type * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type * as TimelineSource from "@thomasfosterau/effect-biz/party/TimelineSource";
import type * as Migrator from "../sql/Migrator.js";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

/** The services of the CRM, but its timeline. */
export type Services =
  | Activities.Activities
  | Consents.Consents
  | Leads.Leads
  | Opportunities.Opportunities
  | Pipelines.Pipelines
  | Segments.Segments;

/** The database, and what the CRM asks the host for. */
export type Dependencies =
  | WithoutCrm<never>
  | UnitOfWork.UnitOfWork
  | Auth.Authorizer.Authorizer
  | EventRecorder.EventRecorder
  | Extension.ExtensionRegistry
  | Id.IdGenerator
  | LastOrders.LastOrders
  | LeadScoring.LeadScoring
  | Parties.Parties
  | Profiles.Profiles;

/** What the module asks of others. Allow it with `LookUp.policies`. */
export const lookUp: LookUp = crmLookUp;

/** The tables of the CRM, for `Migrator.run`: list it with `Foundation.module`. */
export const module: Migrator.Module = Internal.module;

/**
 * The services of the CRM, over the tables of {@link module}.
 *
 * `find` filters and sorts by the fields named here, and takes every
 * condition of `LeadQuery`, `ActivityQuery` and `OpportunityQuery`; any other
 * field is a `ValidationError`:
 *
 * - leads: company, source, status, score and the time of the last enquiry;
 * - segments: name;
 * - activities: type, status and `at`;
 * - pipelines: company and name;
 * - opportunities: company, name, party, pipeline, stage, status, when it was
 *   opened, and its last activity.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Crm from "@thomasfosterau/effect-biz-orm/crm/Crm";
 * import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
 *
 * // Run on the host's database, before anything uses the CRM.
 * export const migrate = Migrator.run([Foundation.module, Crm.module]);
 *
 * console.log(Crm.module.name, Layer.isLayer(Crm.layer), Effect.isEffect(migrate));
 * // "crm" true true
 * ```
 */
export const layer: Layer.Layer<Services, never, Dependencies> = Layer.mergeAll(
  Layer.effect(Activities.Activities, Effect.flatMap(activities, Activities.make)),
  Layer.effect(Consents.Consents, Effect.flatMap(consents, Consents.make)),
  Layer.effect(Opportunities.Opportunities, Effect.flatMap(opportunities, Opportunities.make)),
  Layer.effect(Pipelines.Pipelines, Effect.flatMap(pipelines, Pipelines.make)),
  Layer.effect(Segments.Segments, Effect.flatMap(segments, Segments.make)),
).pipe(
  Layer.provideMerge(Layer.effect(Leads.Leads, Effect.flatMap(leads, Leads.make))),
  Layer.provide(CrmStores.layer),
);

/**
 * What has happened with each party: the activities that are done, and what
 * the host's other modules give as `sources`. Two sources of one name, or one
 * called `"crm"`, are a defect when the layer is built.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Crm from "@thomasfosterau/effect-biz-orm/crm/Crm";
 * import * as TicketTimeline from "@thomasfosterau/effect-biz-orm/service/TicketTimeline";
 *
 * const layer = Crm.layerTimeline(Effect.all([TicketTimeline.source]));
 *
 * console.log(Layer.isLayer(layer)); // true
 * ```
 */
export const layerTimeline = <E, R>(
  sources: Effect.Effect<ReadonlyArray<TimelineSource.TimelineSource>, E, R>,
): Layer.Layer<
  Timeline.Timeline,
  E,
  R | WithoutCrm<never> | Auth.Authorizer.Authorizer | Parties.Parties
> =>
  Layer.effect(
    Timeline.Timeline,
    Effect.gen(function* () {
      const own = yield* CrmStores.from("activities").pipe(CrmStores.provide);
      const parties = yield* partiesAs(crmLookUp);
      return yield* Timeline.make(
        Array.prepend(yield* sources, activitySource(own)),
        mergedWith(parties),
      );
    }),
  );
