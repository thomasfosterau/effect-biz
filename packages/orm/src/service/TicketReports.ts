/**
 * Keeps the facts of support's reports
 * (`@thomasfosterau/effect-biz/service/TicketReports`) in the host's
 * database.
 *
 * Its migrations are apart from those of the tickets, so a host without the
 * reports has none of their tables.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as TicketReports from "@thomasfosterau/effect-biz/service/TicketReports";
import type * as Dialect from "../sql/Dialect.js";
import type * as Migrator from "../sql/Migrator.js";
import type * as SqlUnitOfWork from "../sql/SqlUnitOfWork.js";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import * as Migrations from "../Migrations.js";
import * as Reports from "../Reports.js";
import * as Tables from "../Tables.js";

const targets = Tables.make((tables) =>
  Reports.declare(tables, "ticket_target_facts", TicketReports.Targets, [["day"]]),
);

const ratings = Tables.make((tables) =>
  Reports.declare(tables, "ticket_rating_facts", TicketReports.Ratings, [["day"]]),
);

/** The tables, for `Migrator.run`: list it with `Foundation.module`. */
export const module: Migrator.Module = Migrations.make({
  name: "service-reports",
  dependsOn: ["core"],
  versions: [
    {
      id: "0001_create_ticket_targets",
      declared: Effect.map(targets, ({ table, indexes }) => [table, ...indexes]),
    },
    {
      id: "0002_create_ticket_ratings",
      declared: Effect.zipWith(targets, ratings, (before, { table, indexes }) => [
        before.table,
        ...before.indexes,
        table,
        ...indexes,
      ]),
    },
  ],
});

/**
 * What keeps the facts, over the tables of {@link module}. Give the host's
 * dispatcher `TicketReports.projectTargets` and `projectRatings`.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import * as TicketReports from "@thomasfosterau/effect-biz/service/TicketReports";
 * import * as SqlTicketReports from "@thomasfosterau/effect-biz-orm/service/TicketReports";
 *
 * export const reports = TicketReports.layer.pipe(Layer.provideMerge(SqlTicketReports.layer));
 *
 * console.log(SqlTicketReports.module.name); // "service-reports"
 * ```
 */
export const layer: Layer.Layer<
  TicketReports.TicketReportStore,
  never,
  SqlClient.SqlClient | Dialect.Dialect | SqlUnitOfWork.Committer
> = Layer.effect(
  TicketReports.TicketReportStore,
  Effect.all(
    {
      targets: Effect.flatMap(targets, Reports.make),
      ratings: Effect.flatMap(ratings, Reports.make),
    },
    { concurrency: 1 },
  ),
);
