/** Who has a ticket once it is in a queue, over the stores. */

import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import { Turns } from "@thomasfosterau/effect-biz/service/ProviderInternal";
import type * as Queue from "@thomasfosterau/effect-biz/service/Queue";
import type * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import type { TicketStores } from "./stores.js";
import { TURN, TurnRow } from "./tables.js";

const isFinished = ({ status }: Ticket.Ticket): boolean =>
  status === "resolved" || status === "closed";

/** What puts tickets in queues; the caller opens the transaction. */
export const queueing = ({
  queues,
  turns,
  loads,
}: Pick<TicketStores["Service"], "queues" | "turns" | "loads">) => {
  /**
   * The member whose turn it is, who has had it once this commits. Of two
   * tickets at once, the later to commit starts again and sees the other's.
   */
  const take = Effect.fnUntraced(function* (queue: Queue.Queue) {
    if (queue.assignment === "by-hand") return Option.none();
    const turn = yield* turns.get(queue.id).pipe(
      Effect.asSome,
      // So that whoever inserts it before this does has overtaken the command, which runs again.
      Effect.catchTag("NotFound", () =>
        Effect.as(UnitOfWork.noteReads(TURN, [{ id: queue.id, version: 0 }]), Option.none()),
      ),
    );
    const last = Option.map(turn, (row) => row.last);
    const chosen = Turns.next(queue, last, queue.assignment === "fewest-open" ? yield* loads : []);
    if (Option.isSome(chosen)) {
      const audit = yield* Option.match(turn, {
        onNone: () => Audit.created,
        onSome: (row) => Effect.succeed(row.audit),
      });
      const row = new TurnRow({ id: queue.id, last: chosen.value, audit });
      // Written though a lone member follows themselves, as its version keeps two apart.
      yield* Option.isNone(turn)
        ? turns.insert(row).pipe(
            Effect.catchTag("AlreadyExists", () =>
              Effect.fail(
                new BizError.ConcurrencyConflict({
                  entity: TURN,
                  id: queue.id,
                  expected: 0,
                  actual: 1,
                }),
              ),
            ),
          )
        : turns
            .update(row)
            .pipe(Effect.catchTags({ NotFound: Effect.die, InvalidTransition: Effect.die }));
    }

    return chosen;
  });

  return {
    /** An active queue of the ticket's company, or else an error at the input's field. */
    queueFor: ({ companyId }: Ticket.Ticket, queueId: Queue.QueueId) =>
      Effect.flatMap(queues.getMany([queueId]), (found) =>
        Effect.fromOption(
          Array.findFirst(
            found,
            (queue) => queue.companyId === companyId && !Audit.isArchived(queue),
          ),
          () => BizError.invalid(["queueId"], "Not an active queue of the ticket's company"),
        ),
      ),
    /**
     * Who has the ticket in a queue: whoever has it, where it is finished,
     * where they are a member or (`anybody`) whoever they are; or else who
     * the queue gives it to.
     */
    assigneeIn: (queue: Queue.Queue, ticket: Ticket.Ticket, keeps: "member" | "anybody") =>
      isFinished(ticket) ||
      Option.exists(
        ticket.assignee,
        (account) =>
          keeps === "anybody" ||
          Array.some(queue.members, (member) => Equal.equals(member, account)),
      ) ||
      Option.contains(ticket.queueId, queue.id)
        ? Effect.succeed(ticket.assignee)
        : take(queue),
  };
};
