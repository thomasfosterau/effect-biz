/** What `TicketTargets` does, over the stores. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import {
  documents,
  everyPage,
  fieldsOf,
  happened,
  refuseIf,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import { Clocks, Commands } from "@thomasfosterau/effect-biz/service/ProviderInternal";
import * as ResponseClock from "@thomasfosterau/effect-biz/service/ResponseClock";
import * as ResponseTargets from "@thomasfosterau/effect-biz/service/ResponseTargets";
import type * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
import type * as TicketTargets from "@thomasfosterau/effect-biz/service/TicketTargets";
import * as TicketTargetsEvent from "@thomasfosterau/effect-biz/service/TicketTargetsEvent";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Desk from "./desk.js";
import { queueing } from "./queueing.js";
import { checkQueues } from "./queues.js";

/** What `TicketTargets` calls. */
export const targets = Effect.map(
  Desk.dependencies,
  (dependencies): TicketTargets.Implementation => {
    const { stores, recorder, ids } = dependencies;
    const desk = Desk.deskOf(dependencies);
    const { queueFor, assigneeIn } = queueing(stores);
    const store = documents(ResponseTargets.ENTITY, stores.targets, recorder);
    const generate = <K extends string>(schema: Id.IdSchema<K>) =>
      Effect.provideService(Id.generate(schema), Id.IdGenerator, ids);

    /** Decides a command on each ticket in a unit of work of its own, and gives those it changed. */
    const onEach = <E, R>(
      tickets: ReadonlyArray<Ticket.Ticket>,
      commandFor: (
        ticket: Ticket.Ticket,
        at: DateTime.Utc,
      ) => Effect.Effect<Commands.Command, E, R>,
    ) =>
      Effect.map(
        Effect.forEach(
          tickets,
          ({ id }) =>
            desk.transact(
              Effect.gen(function* () {
                // As it is now, which another command may have changed since it was listed.
                const ticket = yield* stores.tickets.get(id);
                const command = yield* commandFor(ticket, yield* DateTime.now);
                const { version } = ticket.audit;
                const next = yield* desk.execute(id, command, version);

                return Option.liftPredicate(id, () => next.audit.version !== version);
              }),
            ),
          { concurrency: 1 },
        ),
        Array.getSomes,
      );

    /** Where a ticket goes when a target that says so turns out to be missed. */
    const escalationOf = Effect.fnUntraced(function* (ticket: Ticket.Ticket, at: DateTime.Utc) {
      const next = Option.map(ticket.clocks, (clocks) => Clocks.announce(clocks, at));
      const isMissed = Array.some(
        Clocks.alertsOf(ticket.clocks, next),
        ({ alert }) => alert === "missed",
      );
      const configured = isMissed ? yield* stores.targetsOf(ticket.companyId) : Option.none();
      const queueId = Option.gen(function* () {
        const { targetId } = yield* ticket.clocks;
        const { targets: known } = yield* configured;
        const target = yield* Array.findFirst(known, ({ id }) => id === targetId);
        return yield* target.escalateTo;
      });
      if (Option.isNone(queueId)) return Option.none();
      const queue = yield* queueFor(ticket, queueId.value);
      const assignee = yield* assigneeIn(queue, ticket, "member");

      return Option.some(
        new Commands.Enqueue({ queueId: queue.id, ruleId: Option.none(), assignee }),
      );
    });

    return {
      get: Effect.gen(function* () {
        return yield* stores.targetsOf(yield* Tenancy.currentCompany);
      }),
      configure: Effect.fnUntraced(function* ({ hours, targets: given }, version) {
        const companyId = yield* Tenancy.currentCompany;
        const fresh = yield* generate(ResponseTargets.TargetsId);
        const named = yield* Effect.forEach(
          given,
          ({ id, ...target }) =>
            Effect.map(
              id === undefined ? generate(ResponseClock.TargetId) : Effect.succeed(id),
              (targetId) =>
                new ResponseTargets.Target({
                  id: targetId,
                  name: target.name,
                  when: target.when,
                  firstResponse: Option.fromUndefinedOr(target.firstResponse),
                  resolution: Option.fromUndefinedOr(target.resolution),
                  warnBefore: Option.fromUndefinedOr(target.warnBefore),
                  escalateTo: Option.fromUndefinedOr(target.escalateTo),
                }),
            ),
          { concurrency: 1 },
        );
        const kept = Array.flatMap(given, ({ id }) => Array.fromNullishOr(id));
        return yield* desk.transact(
          Effect.gen(function* () {
            const stored = yield* stores.targetsOf(companyId);
            const held = Array.flatMap(Option.toArray(stored), (each) =>
              Array.map(each.targets, ({ id }) => id),
            );
            yield* refuseIf(
              Array.dedupe(kept).length < kept.length ||
                !Array.every(kept, (id) => Array.contains(held, id)),
              () =>
                BizError.invalid(["targets"], "Names a target twice, or one the company has not"),
            );
            yield* checkQueues(
              stores.queues,
              companyId,
              Array.getSomes(Array.map(named, ({ escalateTo }) => escalateTo)),
            );
            const events = (targetsId: ResponseTargets.TargetsId) => [
              happened(TicketTargetsEvent.Configured, { targetsId, companyId }),
            ];
            if (Option.isSome(stored)) {
              const current = yield* store.load(stored.value.id, version);
              const next = new ResponseTargets.ResponseTargets({
                ...fieldsOf(current),
                hours,
                targets: named,
              });
              return yield* store.save(current, { next, events: events(next.id) });
            }
            const next = new ResponseTargets.ResponseTargets({
              id: fresh,
              companyId,
              hours,
              targets: named,
              audit: yield* Audit.created,
            });
            return yield* store.insert({ next, events: events(fresh) });
          }),
        );
      }),
      applyToOpen: Effect.gen(function* () {
        const companyId = yield* Tenancy.currentCompany;
        const unfinished = yield* everyPage((page) =>
          stores.tickets.find(
            { eq: { companyId }, in: { status: ["open", "waiting-on-customer"] } },
            page,
          ),
        );
        return yield* onEach(
          unfinished,
          Effect.fnUntraced(function* (ticket, at) {
            const aim = yield* desk.aimFor(ticket, at);
            return yield* Option.match(aim, {
              // The company has set none, so nothing is applied.
              onNone: () =>
                Effect.succeed(new Commands.Announce({ at, escalation: Option.none() })),
              onSome: (given) =>
                Effect.map(
                  desk.holidaysFor(ticket, at),
                  (holidays) => new Commands.Retarget({ aim: given, holidays }),
                ),
            });
          }),
        );
      }),
      announceDue: Effect.gen(function* () {
        const companyId = yield* Tenancy.currentCompany;
        const now = yield* DateTime.now;
        const due = yield* everyPage((page) =>
          stores.tickets.find(
            { eq: { companyId }, range: { alertAt: { lte: now } }, sort: [{ field: "alertAt" }] },
            page,
          ),
        );
        return yield* onEach(
          due,
          Effect.fnUntraced(function* (ticket, at) {
            return new Commands.Announce({ at, escalation: yield* escalationOf(ticket, at) });
          }),
        );
      }),
    };
  },
);
