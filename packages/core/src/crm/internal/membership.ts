/** Who a segment's criteria hold: what is decided of a party that has been read. */

import type * as Party from "../../party/Party.js";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import type * as Segment from "../Segment.js";

/** Whether a party meets the criteria that need nothing but the party, and that a query may only narrow. */
export const isWithin =
  ({ roles, tags, locations }: Segment.Criteria) =>
  (party: Party.Party): boolean =>
    (roles === undefined || Array.some(roles, (role) => party.roles.includes(role))) &&
    (tags === undefined || Array.some(tags, (tag) => party.tags.includes(tag))) &&
    (locations === undefined ||
      Array.some(party.addresses, ({ address }) =>
        Array.some(
          locations,
          ({ country, subdivision }) =>
            address.country === country &&
            (subdivision === undefined || Option.contains(address.subdivision, subdivision)),
        ),
      ));

/** Whether an order at `at` is as many days before `now` as a criterion asks. */
export const isOrderedWithin = (
  { atLeastDaysAgo, atMostDaysAgo }: Segment.LastOrdered,
  now: DateTime.Utc,
  at: DateTime.Utc,
): boolean =>
  (atLeastDaysAgo === undefined ||
    DateTime.isLessThanOrEqualTo(at, DateTime.subtract(now, { days: atLeastDaysAgo }))) &&
  (atMostDaysAgo === undefined ||
    DateTime.isGreaterThanOrEqualTo(at, DateTime.subtract(now, { days: atMostDaysAgo })));
