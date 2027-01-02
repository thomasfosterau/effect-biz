/** What `Queues` and `TicketRouting` do, over the stores. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import {
  documents,
  everyPage,
  fieldsOf,
  happened,
  lifecycle,
  lifecycleTools,
  patched,
  refuseIf,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import * as Queue from "@thomasfosterau/effect-biz/service/Queue";
import * as QueueEvent from "@thomasfosterau/effect-biz/service/QueueEvent";
import type * as Queues from "@thomasfosterau/effect-biz/service/Queues";
import type * as TicketRouting from "@thomasfosterau/effect-biz/service/TicketRouting";
import * as TicketRoutingEvent from "@thomasfosterau/effect-biz/service/TicketRoutingEvent";
import * as RoutingRules from "@thomasfosterau/effect-biz/service/RoutingRules";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { TicketStores } from "./stores.js";

/** Refuses a queue that is not an active one of the company's, which has few, so all are read. */
export const checkQueues = Effect.fnUntraced(function* (
  queues: TicketStores["Service"]["queues"],
  companyId: Tenancy.CompanyId,
  named: ReadonlyArray<Queue.QueueId>,
) {
  const active = yield* everyPage((request) => queues.find({ eq: { companyId } }, request));
  yield* refuseIf(
    !Array.every(named, (id) => Array.some(active, (queue) => queue.id === id)),
    () =>
      new BizError.BusinessRuleViolation({
        code: "service.unknown-queue",
        reason: "Tickets are sent only to an active queue of the company",
      }),
  );
});

const dependencies = Effect.all(
  { stores: Effect.service(TicketStores), tools: lifecycleTools },
  { concurrency: 1 },
);

/** Every queue that a company's rules send tickets to. */
const queuesIn = ({
  rules,
  defaultQueueId,
}: Pick<RoutingRules.RoutingRules, "rules" | "defaultQueueId">): ReadonlyArray<Queue.QueueId> => [
  ...Array.map(rules, ({ queueId }) => queueId),
  ...Option.toArray(defaultQueueId),
];

/** What `Queues` calls. */
export const queues = Effect.map(dependencies, ({ stores, tools }): Queues.Implementation => {
  const { transact, insert, change, generate, archive, ...common } = lifecycle(tools, {
    entity: Queue.ENTITY,
    repository: stores.queues,
    events: QueueEvent,
    payload: QueueEvent.payloadOf,
  });

  return {
    ...common,
    create: Effect.fnUntraced(function* ({ name, members = [], assignment = "by-hand" }) {
      const queue = new Queue.Queue({
        id: yield* generate(Queue.QueueId),
        companyId: yield* Tenancy.currentCompany,
        name,
        members: Array.dedupe(members),
        assignment,
        audit: yield* Audit.created,
      });
      return yield* transact(insert(queue));
    }),
    update: (id, { members, ...input }, version) =>
      change(id, Option.fromUndefinedOr(version), (current) =>
        Effect.succeed(
          new Queue.Queue(
            patched(current, {
              ...input,
              ...(members !== undefined && { members: Array.dedupe(members) }),
            }),
          ),
        ),
      ),
    archive: (id, version) =>
      transact(
        Effect.gen(function* () {
          const { companyId } = yield* stores.queues.get(id);
          const routing = yield* stores.routingOf(companyId);
          yield* refuseIf(
            Option.exists(routing, (rules) => Array.contains(queuesIn(rules), id)),
            () =>
              new BizError.BusinessRuleViolation({
                code: "service.queue-in-use",
                reason: "The company's routing rules send tickets to this queue",
              }),
          );
          const configured = yield* stores.targetsOf(companyId);
          yield* refuseIf(
            Option.exists(configured, ({ targets }) =>
              Array.some(targets, ({ escalateTo }) => Option.contains(escalateTo, id)),
            ),
            () =>
              new BizError.BusinessRuleViolation({
                code: "service.queue-in-use",
                reason: "The company's response targets send late tickets to this queue",
              }),
          );
          return yield* archive(id, version);
        }),
      ),
  };
});

/** What `TicketRouting` calls. */
export const routing = Effect.map(
  dependencies,
  ({ stores, tools }): TicketRouting.Implementation => {
    const store = documents(RoutingRules.ENTITY, stores.routing, tools.recorder);
    const { transact, generate } = lifecycle(tools, {
      entity: Queue.ENTITY,
      repository: stores.queues,
      events: QueueEvent,
      payload: QueueEvent.payloadOf,
    });

    return {
      get: Effect.gen(function* () {
        return yield* stores.routingOf(yield* Tenancy.currentCompany);
      }),
      configure: Effect.fnUntraced(function* ({ rules: given, defaultQueueId }, version) {
        const companyId = yield* Tenancy.currentCompany;
        const fresh = yield* generate(RoutingRules.RoutingId);
        const rules = yield* Effect.forEach(
          given ?? [],
          ({ id, ...rule }) =>
            Effect.map(
              id === undefined ? generate(RoutingRules.RuleId) : Effect.succeed(id),
              (ruleId) => new RoutingRules.Rule({ ...rule, id: ruleId }),
            ),
          { concurrency: 1 },
        );
        const kept = Array.flatMap(given ?? [], ({ id }) => Array.fromNullishOr(id));
        return yield* transact(
          Effect.gen(function* () {
            const stored = yield* stores.routingOf(companyId);
            const held = Array.flatMap(Option.toArray(stored), (each) =>
              Array.map(each.rules, ({ id }) => id),
            );
            yield* refuseIf(
              Array.dedupe(kept).length < kept.length ||
                !Array.every(kept, (id) => Array.contains(held, id)),
              () => BizError.invalid(["rules"], "Names a rule twice, or one the company has not"),
            );
            yield* checkQueues(
              stores.queues,
              companyId,
              queuesIn({ rules, defaultQueueId: defaultQueueId ?? Option.none() }),
            );
            const changes = {
              ...(given !== undefined && { rules }),
              ...(defaultQueueId !== undefined && { defaultQueueId }),
            };
            const events = (routingId: RoutingRules.RoutingId) => [
              happened(TicketRoutingEvent.Configured, { routingId, companyId }),
            ];
            if (Option.isSome(stored)) {
              const current = yield* store.load(stored.value.id, version);
              const next = new RoutingRules.RoutingRules({ ...fieldsOf(current), ...changes });
              return yield* store.save(current, { next, events: events(next.id) });
            }
            const audit = yield* Audit.created;
            const next = new RoutingRules.RoutingRules({
              rules: [],
              defaultQueueId: Option.none(),
              ...changes,
              id: fresh,
              companyId,
              audit,
            });
            return yield* store.insert({ next, events: events(fresh) });
          }),
        );
      }),
    };
  },
);
