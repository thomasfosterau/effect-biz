/** What a ticket's clocks are given by, over the stores and the holidays. */

import * as BizError from "@thomasfosterau/effect-biz/BizError";
import type * as HolidayCalendar from "@thomasfosterau/effect-biz/HolidayCalendar";
import * as BusinessHours from "@thomasfosterau/effect-biz/service/BusinessHours";
import { Commands } from "@thomasfosterau/effect-biz/service/ProviderInternal";
import * as ResponseClock from "@thomasfosterau/effect-biz/service/ResponseClock";
import * as ResponseTargets from "@thomasfosterau/effect-biz/service/ResponseTargets";
import type * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { customerGroupOf, type Profiles } from "./customers.js";
import type { TicketStores } from "./stores.js";

/** What a ticket is matched to a target by. */
type Facts = Pick<Ticket.Ticket, "companyId" | "priority" | "organisationId" | "requester">;

const longestOf = (times: ReadonlyArray<Option.Option<ResponseClock.Minutes>>): number =>
  Array.reduce(Array.getSomes(times), 0, (most, each) => Math.max(most, each));

/** What the commands of a ticket with clocks need to know. */
export const timing = ({
  stores: { targetsOf },
  profiles,
  calendars,
}: {
  readonly stores: Pick<TicketStores["Service"], "targetsOf">;
  readonly profiles: Profiles;
  readonly calendars: HolidayCalendar.HolidayCalendars["Service"];
}) => {
  /** The days off in some hours, from a moment until this much working time after another. */
  const daysOff = (
    hours: BusinessHours.BusinessHours,
    {
      since,
      at,
      minutes,
    }: {
      readonly since: DateTime.Utc;
      readonly at: DateTime.Utc;
      readonly minutes: number;
    },
  ) =>
    Option.match(hours.holidays, {
      onNone: () => Effect.succeed([]),
      onSome: (region) =>
        Effect.map(
          calendars.holidaysBetween(
            BusinessHours.dateOf(hours, since),
            BusinessHours.horizon(hours, at, minutes),
            region,
          ),
          Array.map(({ date }) => date),
        ),
    });

  /** The holidays that the clocks of a ticket go by, from when they last started. */
  const holidaysFor = (
    { clocks }: Pick<Ticket.Ticket, "clocks">,
    at: DateTime.Utc,
  ): Effect.Effect<Commands.Reply["holidays"], BizError.Unavailable> =>
    Option.match(clocks, {
      onNone: () => Effect.succeed([]),
      onSome: (each) => {
        const running = Array.map(ResponseClock.entries(each), ([, clock]) => clock);
        return daysOff(each.hours, {
          since: Array.reduce(
            Array.getSomes(Array.map(running, ({ runningSince }) => runningSince)),
            at,
            (first, since) => DateTime.min(first, since),
          ),
          at,
          minutes: longestOf(Array.map(running, ({ allowed }) => Option.some(allowed))),
        });
      },
    });

  /** The target that a ticket is to have, if the company has set any. */
  const aimFor = Effect.fnUntraced(function* (facts: Facts, at: DateTime.Utc) {
    const configured = yield* targetsOf(facts.companyId);
    if (Option.isNone(configured)) return Option.none();
    const { hours, targets } = configured.value;
    const { priority } = facts;
    const customerGroup = Array.some(targets, ({ when }) => when.customerGroups !== undefined)
      ? yield* customerGroupOf(profiles, facts)
      : Option.none();
    const target = ResponseTargets.targetFor(targets, { priority, customerGroup });
    const minutes = Option.match(target, {
      onNone: () => 0,
      onSome: ({ firstResponse, resolution }) => longestOf([firstResponse, resolution]),
    });
    const holidays = yield* daysOff(hours, { since: at, at, minutes });

    return Option.some(
      new Commands.Aim({
        target,
        calendar: new BusinessHours.Calendar({ hours, holidays }),
        at,
      }),
    );
  });

  return { holidaysFor, aimFor };
};
