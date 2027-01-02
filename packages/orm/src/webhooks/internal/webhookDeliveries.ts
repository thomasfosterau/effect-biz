/** What the delivery log and its queue do, over their tables. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import { everyPage, expecting, lifecycleTools } from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Page from "@thomasfosterau/effect-biz/Page";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import type * as WebhookDeliveries from "@thomasfosterau/effect-biz/webhooks/WebhookDeliveries";
import * as WebhookDelivery from "@thomasfosterau/effect-biz/webhooks/WebhookDelivery";
import * as WebhookDeliveryQueue from "@thomasfosterau/effect-biz/webhooks/WebhookDeliveryQueue";
import * as WebhookEndpoint from "@thomasfosterau/effect-biz/webhooks/WebhookEndpoint";
import * as Client from "@thomasfosterau/effect-orm/Client";
import * as Database from "@thomasfosterau/effect-orm/Database";
import { and, eq, gte, lt } from "@thomasfosterau/effect-orm/Expr";
import * as Table from "@thomasfosterau/effect-orm/Table";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Repository from "../../Repository.js";
import * as Statements from "../../Statements.js";
import * as Column from "../../sql/Column.js";
import { conditions } from "../../sql/internal/conditions.js";
import * as SqlFailure from "../../sql/internal/sqlFailure.js";
import * as RowSecurity from "../../sql/RowSecurity.js";
import * as SqlUnitOfWork from "../../sql/SqlUnitOfWork.js";
import { deliveryTables } from "./tables.js";
import type { webhookEndpoints } from "./webhookEndpoints.js";

const Claimed = Schema.Array(
  Schema.Struct({ delivery_id: WebhookDelivery.WebhookDeliveryId, tenant_id: Tenancy.TenantId }),
);

/** The log and the queue, over the endpoints that they send to. */
export const webhookDeliveries = Effect.fnUntraced(function* ({
  endpoints,
  turnOff,
}: Pick<Effect.Success<ReturnType<typeof webhookEndpoints>>, "endpoints" | "turnOff">) {
  const { unitOfWork, ids } = yield* lifecycleTools;
  const client = yield* SqlClient.SqlClient;
  const committer = yield* SqlUnitOfWork.Committer;
  const { sql, among } = yield* conditions;
  const { timestamp } = yield* Column.columns;
  const { webhookDeliveries: log, webhookQueue: queue } = yield* deliveryTables;
  const db = yield* Effect.orDie(
    Client.make(Database.make("webhooks", { webhookDeliveries: log, webhookQueue: queue })),
  );
  const queueName = sql(Table.qualifiedName(queue));
  const encodeTime = (at: DateTime.Utc) => Effect.orDie(Schema.encodeEffect(timestamp)(at));
  const statementOf = (query: Statements.Query) =>
    Effect.provideService(Statements.statement(query), SqlClient.SqlClient, client);

  /** A delivery's place in the queue. What was delivered once stays known, whatever a replay comes to. */
  const queued = (delivery: WebhookDelivery.WebhookDelivery, tenantId: Tenancy.TenantId) => {
    const place = {
      dueAt: delivery.nextAttemptAt,
      settledAt: delivery.settledAt,
    };
    const deliveredAt = Option.filter(delivery.settledAt, () => delivery.status === "delivered");
    return db
      .insert(queue)
      .values({
        deliveryId: delivery.id,
        tenantId,
        endpointId: delivery.endpointId,
        ...place,
        deliveredAt,
      })
      .onConflictDoUpdate({
        target: [queue.deliveryId],
        set: Option.isSome(deliveredAt) ? { ...place, deliveredAt } : place,
      });
  };
  const repository = yield* Repository.make({
    table: log,
    entity: Entity.make(WebhookDelivery.ENTITY, WebhookDelivery.WebhookDelivery),
    filterable: {
      endpointId: "id",
      eventId: "id",
      eventType: "text",
      status: "text",
      startedAt: "timestamp",
    },
    alongside: (delivery, tenantId) =>
      Effect.map(statementOf(queued(delivery, tenantId)), (statement) => [{ statement }]),
  });
  const transact = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    UnitOfWork.within(unitOfWork, effect);

  /** Whether anything was delivered to an endpoint since a moment. */
  const hasDelivered = (endpointId: WebhookEndpoint.WebhookEndpointId, since: DateTime.Utc) =>
    Effect.flatMap(Tenancy.currentTenant, (tenantId) =>
      Statements.read(
        db
          .select({ id: queue.deliveryId })
          .from(queue)
          .where(
            and(
              eq(queue.tenantId, tenantId),
              eq(queue.endpointId, endpointId),
              gte(queue.deliveredAt, since),
            ),
          )
          .limit(1),
      ),
    ).pipe(Effect.map(Array.isReadonlyArrayNonEmpty));

  const enqueue = (messages: ReadonlyArray<WebhookDeliveryQueue.Message>) =>
    transact(
      Effect.gen(function* () {
        const enabled = yield* everyPage(
          (request) => endpoints.find({ eq: { status: "enabled" } }, request),
          { limit: Page.maxLimit },
        );
        const wanted = Array.flatMap(messages, (message) =>
          Array.map(
            Array.filter(enabled, (endpoint) => WebhookEndpoint.wants(endpoint, message)),
            ({ id }) => ({ endpointId: id, message }),
          ),
        );
        if (!Array.isReadonlyArrayNonEmpty(wanted)) return;
        const started = yield* everyPage((request) =>
          repository.findWhere({}, request, [
            among("event_id", Array.dedupe(Array.map(wanted, ({ message }) => message.eventId))),
          ]),
        );
        const audit = yield* Audit.created;
        yield* Effect.forEach(
          Array.filter(
            wanted,
            ({ endpointId, message }) =>
              !Array.some(
                started,
                (one) => one.endpointId === endpointId && one.eventId === message.eventId,
              ),
          ),
          ({ endpointId, message: { eventId, type, body } }) =>
            Effect.flatMap(
              Effect.provideService(
                Id.generate(WebhookDelivery.WebhookDeliveryId),
                Id.IdGenerator,
                ids,
              ),
              (id) =>
                repository.insert(
                  new WebhookDelivery.WebhookDelivery({
                    id,
                    endpointId,
                    eventId,
                    eventType: type,
                    body,
                    status: "pending",
                    startedAt: audit.createdAt,
                    tries: 0,
                    attempts: [],
                    nextAttemptAt: Option.some(audit.createdAt),
                    settledAt: Option.none(),
                    audit,
                  }),
                ),
            ).pipe(Effect.catchTag("AlreadyExists", Effect.die)),
          { concurrency: 1, discard: true },
        );
      }),
      // The queries are its own.
    ).pipe(Effect.catchTag("ValidationError", Effect.die));

  /** Takes what is due until `until`: the first of each tenant's endpoints, tenants in turn. */
  const take = Effect.fnUntraced(function* (limit: number, now: DateTime.Utc, until: DateTime.Utc) {
    const at = yield* encodeTime(now);
    return yield* client`UPDATE ${queueName} SET due_at = ${yield* encodeTime(until)}
      WHERE due_at <= ${at} AND delivery_id IN (
        SELECT delivery_id FROM (
          SELECT delivery_id, due_at, ROW_NUMBER() OVER (
            PARTITION BY tenant_id ORDER BY place, due_at, delivery_id
          ) AS turn
          FROM (
            SELECT delivery_id, tenant_id, due_at, ROW_NUMBER() OVER (
              PARTITION BY tenant_id, endpoint_id ORDER BY due_at, delivery_id
            ) AS place
            FROM ${queueName} WHERE due_at <= ${at}
          ) AS placed
        ) AS turns
        ORDER BY turn, due_at, delivery_id LIMIT ${Math.max(0, limit)}
      ) RETURNING delivery_id, tenant_id`.pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Claimed)),
      Effect.catchTags({ SqlError: SqlFailure.raise, SchemaError: Effect.die }),
    );
  }, RowSecurity.acrossTenants);

  /** One tenant's claims, with what is known of them now. */
  const claimsOf = (
    tenantId: Tenancy.TenantId,
    deliveryIds: ReadonlyArray<WebhookDelivery.WebhookDeliveryId>,
  ) =>
    Effect.gen(function* () {
      const deliveries = yield* repository.getMany(deliveryIds);
      const found = yield* endpoints.getMany(
        Array.dedupe(Array.map(deliveries, ({ endpointId }) => endpointId)),
      );
      const byId = HashMap.fromIterable(
        Array.map(found, (endpoint) => [endpoint.id, endpoint] as const),
      );

      return Array.getSomes(
        Array.map(deliveries, (delivery) =>
          Option.map(
            HashMap.get(byId, delivery.endpointId),
            (endpoint): WebhookDeliveryQueue.Claim => ({ tenantId, delivery, endpoint }),
          ),
        ),
      );
    }).pipe(Tenancy.withTenant(tenantId));

  const queueing = WebhookDeliveryQueue.WebhookDeliveryQueue.of({
    enqueue,
    claim: Effect.fnUntraced(function* ({ limit, leaseFor }) {
      const now = yield* DateTime.now;
      const taken = yield* take(limit, now, DateTime.addDuration(now, leaseFor));
      const byTenant = yield* Effect.forEach(
        Array.dedupe(Array.map(taken, ({ tenant_id }) => tenant_id)),
        (tenantId) =>
          claimsOf(
            tenantId,
            Array.map(
              Array.filter(taken, ({ tenant_id }) => tenant_id === tenantId),
              ({ delivery_id }) => delivery_id,
            ),
          ),
        { concurrency: 4 },
      );

      return Array.flatten(byTenant);
    }),
    settle: (next) =>
      transact(
        Effect.gen(function* () {
          yield* repository.update(next);
          const verdict = WebhookDelivery.verdictOf(next);
          if (Option.isNone(verdict)) return;
          const isWorking =
            verdict.value === "failing" && (yield* hasDelivered(next.endpointId, next.startedAt));
          if (!isWorking) yield* turnOff(next.endpointId, verdict.value);
        }),
      ).pipe(
        // Nothing deletes a pending delivery or an endpoint, or archives a delivery.
        Effect.catchTags({
          NotFound: Effect.die,
          InvalidTransition: Effect.die,
          ValidationError: Effect.die,
        }),
      ),
    purge: Effect.fnUntraced(function* (olderThan) {
      const before = DateTime.subtractDuration(yield* DateTime.now, olderThan);
      const tenants = yield* RowSecurity.acrossTenants(
        Statements.read(
          db
            .selectDistinct({ tenantId: queue.tenantId })
            .from(queue)
            .where(lt(queue.settledAt, before)),
        ),
      );
      yield* Effect.forEach(
        tenants,
        ({ tenantId }) =>
          Effect.forEach(
            [
              db.deleteFrom(log).where(and(eq(log.tenantId, tenantId), lt(log.settledAt, before))),
              db
                .deleteFrom(queue)
                .where(and(eq(queue.tenantId, tenantId), lt(queue.settledAt, before))),
            ],
            statementOf,
            { concurrency: 1 },
          ).pipe(
            Effect.flatMap((old) => committer.commit(Array.map(old, SqlUnitOfWork.unguarded))),
            Effect.catchTag("ConcurrencyConflict", Effect.die),
            Tenancy.withTenant(tenantId),
          ),
        { concurrency: 1, discard: true },
      );
    }),
  });

  const implementation: WebhookDeliveries.Implementation = {
    get: repository.get,
    find: repository.find,
    replay: (id, version) =>
      transact(
        Effect.gen(function* () {
          const current = yield* repository.get(id);
          if (version !== undefined && version !== current.audit.version) {
            return yield* new BizError.ConcurrencyConflict({
              entity: WebhookDelivery.ENTITY,
              id,
              expected: version,
              actual: current.audit.version,
            });
          }
          yield* expecting(
            WebhookDelivery.ENTITY,
            current,
            ["delivered", "failed", "cancelled"],
            "replay",
          );
          const { status, audit } = yield* endpoints.get(current.endpointId);
          yield* expecting(
            WebhookEndpoint.ENTITY,
            {
              id: current.endpointId,
              status: Option.isSome(audit.archivedAt) ? "archived" : status,
            },
            ["enabled"],
            "replay to",
          );

          return yield* repository.update(WebhookDelivery.replayed(current, yield* DateTime.now));
        }),
      ),
  };

  return { implementation, queueing };
});
