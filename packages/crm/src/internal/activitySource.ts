import * as TimelineSource from "@thomasfosterau/effect-biz-party/TimelineSource";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Activity from "../Activity.js";
import type * as ActivityRepository from "../ActivityRepository.js";

/** The name of this package's own source, and the prefix of its entries' types. */
export const NAME = "crm";

const PREFIX = `${NAME}.`;

const isActivityId = Schema.is(Activity.ActivityId);

const entryOf = ({ id, type, at, subject, body }: Activity.Activity) =>
  new TimelineSource.TimelineEntry({
    id,
    type: `${PREFIX}${type}`,
    at,
    title: subject,
    detail: body,
    record: Option.some({ type: Activity.ENTITY, id }),
  });

/** The activities that are done, as a party's timeline shows them. */
export const activitySource = (
  activities: ActivityRepository.Port,
): TimelineSource.TimelineSource => ({
  name: NAME,
  read: Effect.fnUntraced(function* ({ partyIds, types, at, afterId, limit }) {
    const own = Option.map(Option.fromUndefinedOr(types), (each) =>
      Arr.map(
        Arr.filter(each, (type) => type.startsWith(PREFIX)),
        (type) => type.slice(PREFIX.length),
      ),
    );
    if (Option.exists(own, Arr.isReadonlyArrayEmpty)) return [];
    const { items } = yield* (
      activities
        .find(
          {
            partyIds,
            eq: { status: "done" },
            ...(Option.isSome(own) && { in: { type: own.value } }),
            range: {
              ...(at !== undefined && { at }),
              ...(isActivityId(afterId) && { id: { gt: afterId } }),
            },
            sort: [{ field: "at", direction: "desc" }],
          },
          { limit },
        )
        // The query is this module's own.
        .pipe(Effect.catchTag("ValidationError", Effect.die))
    );
    return Arr.map(items, entryOf);
  }),
});
