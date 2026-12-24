/**
 * Whom a price list or a discount is for: named customers, groups of them, or
 * everyone, and on which channels.
 *
 * See {@link standingOf} for an example.
 *
 * @module
 */

import * as Party from "@thomasfosterau/effect-biz-party/Party";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as O from "effect/Order";
import * as Schema from "effect/Schema";

const Text = Schema.Trimmed.check(Schema.isNonEmpty());

/** Whom something is for: everyone when it names no customer and no group, on every channel when it names none. */
export const Audience = Schema.Struct({
  /** The customers it is for. */
  customerIds: Schema.Array(Party.PartyId),
  /** The groups of customers it is for, as customer profiles name them: `"wholesale"`. */
  groups: Schema.Array(Text),
  /** The channels it holds on, by the host's names: `"web"`. */
  channels: Schema.Array(Text),
});

/** Whom something is for. */
export type Audience = typeof Audience.Type;

/** Whom something is for, as a command gives it: what is left out names nobody. */
export const AudienceInput = Schema.Struct({
  /** The customers it is for. */
  customerIds: Schema.optionalKey(Schema.Array(Party.PartyId)),
  /** The groups of customers it is for. */
  groups: Schema.optionalKey(Schema.Array(Text)),
  /** The channels it holds on. */
  channels: Schema.optionalKey(Schema.Array(Text)),
});

/** Whom something is for, as a command gives it. */
export type AudienceInput = typeof AudienceInput.Type;

/** An audience from what a command gave. */
export const make = ({ customerIds, groups, channels }: AudienceInput = {}): Audience => ({
  customerIds: customerIds ?? [],
  groups: groups ?? [],
  channels: channels ?? [],
});

/** Who is buying, and where. */
export interface Buyer {
  /** The customer. */
  readonly customerId: Option.Option<Party.PartyId>;
  /** The group they are in. */
  readonly group: Option.Option<string>;
  /** The channel they buy on. */
  readonly channel: Option.Option<string>;
}

/** What makes something hold for a buyer. */
export interface Standing {
  /** Whether it names them, their group, or neither. */
  readonly by: "customer" | "group" | "everyone";
  /** Whether it names their channel. */
  readonly isForChannel: boolean;
}

const names = <A>(list: ReadonlyArray<A>, value: Option.Option<A>) =>
  Option.exists(value, (one) => list.includes(one));

/**
 * What makes something hold for a buyer; `None` when it does not.
 *
 * @example
 * ```ts
 * import { Option } from "effect";
 * import * as Audience from "@thomasfosterau/effect-biz-catalogue/Audience";
 *
 * const wholesale = Audience.make({ groups: ["wholesale"] });
 * const buyer = { customerId: Option.none(), group: Option.some("wholesale"), channel: Option.none() };
 * console.log(Audience.standingOf(wholesale, buyer)); // Some({ by: "group", isForChannel: false })
 * console.log(Audience.standingOf(wholesale, { ...buyer, group: Option.none() })); // None
 * ```
 */
export const standingOf = (
  { customerIds, groups, channels }: Audience,
  { customerId, group, channel }: Buyer,
): Option.Option<Standing> => {
  const isForChannel = Arr.isReadonlyArrayNonEmpty(channels);
  if (isForChannel && !names(channels, channel)) return Option.none();
  if (names(customerIds, customerId)) return Option.some({ by: "customer", isForChannel });
  if (names(groups, group)) return Option.some({ by: "group", isForChannel });
  return Arr.isReadonlyArrayEmpty(customerIds) && Arr.isReadonlyArrayEmpty(groups)
    ? Option.some({ by: "everyone", isForChannel })
    : Option.none();
};

const nearness = { customer: 0, group: 1, everyone: 2 };

/** The most particular first: what names the customer, then their group; and of two alike, what names the channel. */
export const Precedence: O.Order<Standing> = O.combine(
  O.mapInput(O.Number, ({ by }: Standing) => nearness[by]),
  O.mapInput(O.flip(O.Boolean), ({ isForChannel }: Standing) => isForChannel),
);
