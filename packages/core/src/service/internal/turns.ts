/** Whose turn a ticket is: pure, over who had the last one and what each member has. */

import type * as Party from "../../party/Party.js";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import type * as Queue from "../Queue.js";

const isSame = (left: Party.Account, right: Party.Account): boolean =>
  left.type === right.type && left.id === right.id;

/** The members, whoever comes after the last one first. */
const fromNext = (
  members: ReadonlyArray<Party.Account>,
  last: Option.Option<Party.Account>,
): ReadonlyArray<Party.Account> =>
  Option.match(
    Option.flatMap(last, (account) =>
      Array.findFirstIndex(members, (each) => isSame(each, account)),
    ),
    {
      onNone: () => members,
      onSome: (index) => [...Array.drop(members, index + 1), ...Array.take(members, index + 1)],
    },
  );

/** How many unfinished tickets an account has. */
export interface Load {
  readonly account: Party.Account;
  readonly open: number;
}

/**
 * The member a ticket is given to, if any. Of several with the fewest, it is
 * the one whose turn comes first.
 */
export const next = (
  { members, assignment }: Pick<Queue.Queue, "members" | "assignment">,
  last: Option.Option<Party.Account>,
  loads: ReadonlyArray<Load>,
): Option.Option<Party.Account> => {
  const inTurn = fromNext(members, last);
  const openOf = (account: Party.Account) =>
    Option.match(
      Array.findFirst(loads, (load) => isSame(load.account, account)),
      { onNone: () => 0, onSome: ({ open }) => open },
    );
  const candidates = {
    "by-hand": [],
    "in-turn": inTurn,
    "fewest-open": Array.sort(inTurn, Order.mapInput(Order.Number, openOf)),
  }[assignment];
  return Array.head(candidates);
};
