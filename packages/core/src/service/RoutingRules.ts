/**
 * Which queue a new ticket goes to: a company's rules, tried in their order,
 * and the queue for a ticket that none of them fits.
 *
 * {@link queueFor} decides, and reads nothing. The rules are written only
 * through `./TicketRouting`.
 *
 * See {@link queueFor} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as Id from "../Id.js";
import * as Tenancy from "../Tenancy.js";
import * as Queue from "./Queue.js";
import * as Ticket from "./Ticket.js";

/** The kind of entity a company's rules are: what errors, events and policies name. */
export const ENTITY = "TicketRouting";

/** The id of a company's rules, as a whole. */
export const RoutingId = Id.make("TicketRoutingId");

/** The id of a company's rules, as a whole. */
export type RoutingId = typeof RoutingId.Type;

/** The id of one rule. */
export const RuleId = Id.make("TicketRoutingRuleId");

/** The id of one rule. */
export type RuleId = typeof RuleId.Type;

const Text = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(200));

/** The values that a condition admits: any of them will do. */
const anyOf = <S extends Schema.Top>(value: S) =>
  Schema.optionalKey(Schema.NonEmptyArray(value).check(Schema.isMaxLength(100)));

/**
 * What a rule asks of a ticket. Each condition given must hold, and a ticket
 * that lacks what one asks about does not meet it. With none, every ticket fits.
 */
export const Conditions = Schema.Struct({
  /** Its category is one of these, to the letter. */
  categories: anyOf(Text),
  /** It came by one of these channels. */
  channels: anyOf(Ticket.Channel),
  /** Its priority is one of these. */
  priorities: anyOf(Ticket.Priority),
  /** It is in one of these languages: `"fr"` admits `"fr-CA"` too, and case does not matter. */
  languages: anyOf(Ticket.Language),
  /** The customer's profile with the company puts them in one of these groups. A guest is in none. */
  customerGroups: anyOf(Text),
});

/** What a rule asks of a ticket. */
export type Conditions = typeof Conditions.Type;

/** A rule: the tickets that meet its conditions go to its queue. */
export class Rule extends Schema.Class<Rule, { readonly brand: unique symbol }>(
  "@effect-biz/service/RoutingRules/Rule",
)({
  /** Its id, which events name. */
  id: RuleId,
  /** What staff call it. */
  name: Text,
  /** What it asks of a ticket. */
  when: Conditions,
  /** Where the tickets go. */
  queueId: Queue.QueueId,
}) {}

const maxRules = Schema.isMaxLength(500);

/** A company's rules. */
export class RoutingRules extends Schema.Class<RoutingRules, { readonly brand: unique symbol }>(
  "@effect-biz/service/RoutingRules/RoutingRules",
)({
  /** Its id. */
  id: RoutingId,
  /** The company, which has one of these. */
  companyId: Tenancy.CompanyId,
  /** The rules: the first that a ticket fits decides. */
  rules: Schema.Array(Rule).check(maxRules),
  /** Where a ticket goes that fits none; it is in no queue when this is `None`. */
  defaultQueueId: Schema.OptionFromNullOr(Queue.QueueId),
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/** A rule as a command gives it. */
export const RuleInput = Schema.Struct({
  /** The rule it was, for one that stays; a new one has none. */
  id: Schema.optionalKey(RuleId),
  /** What staff call it. */
  name: Text,
  /** What it asks of a ticket. */
  when: Conditions,
  /** Where the tickets go. */
  queueId: Queue.QueueId,
});

/** A rule as a command gives it. */
export type RuleInput = typeof RuleInput.Type;

/** What to set; what is left out stays as it is. */
export const ConfigureInput = Schema.Struct({
  /** Every rule, in order: they take the place of those there are. */
  rules: Schema.optionalKey(Schema.Array(RuleInput).check(maxRules)),
  /** Where a ticket goes that fits none; `None` leaves it in no queue. */
  defaultQueueId: Schema.optionalKey(Schema.OptionFromNullOr(Queue.QueueId)),
});

/** What to set. */
export type ConfigureInput = typeof ConfigureInput.Type;

/** What the rules know of a ticket. */
export interface Facts extends Pick<
  Ticket.Ticket,
  "category" | "channel" | "priority" | "language"
> {
  /** The group that the customer's profile with the company puts them in. */
  readonly customerGroup: Option.Option<string>;
}

/** Where a ticket goes, and the rule that said so; `None` for the default queue. */
export interface Route {
  readonly queueId: Queue.QueueId;
  readonly ruleId: Option.Option<RuleId>;
}

const isLanguage = (asked: string, language: string): boolean =>
  `${language.toLowerCase()}-`.startsWith(`${asked.toLowerCase()}-`);

/** Whether a condition, if it is given, admits a value. */
const isAmong = (
  values: ReadonlyArray<string> = [],
  value: Option.Option<string>,
  matches: (asked: string, value: string) => boolean = (asked, each) => asked === each,
): boolean =>
  // A condition that is given has at least one value.
  !Array.isReadonlyArrayNonEmpty(values) ||
  Option.exists(value, (each) => Array.some(values, (asked) => matches(asked, each)));

/** Whether a ticket meets every condition given. */
const fits = (
  { categories, channels, priorities, languages, customerGroups }: Conditions,
  { category, channel, priority, language, customerGroup }: Facts,
): boolean => {
  return (
    isAmong(categories, category) &&
    isAmong(channels, Option.some(channel)) &&
    isAmong(priorities, Option.some(priority)) &&
    isAmong(languages, language, isLanguage) &&
    isAmong(customerGroups, customerGroup)
  );
};

/**
 * Where a ticket goes: to the queue of the first rule that it fits, or else
 * to the default one. `None` when that leaves it nowhere.
 *
 * @example
 * ```ts
 * import { Option } from "effect";
 * import * as Queue from "@thomasfosterau/effect-biz/service/Queue";
 * import * as RoutingRules from "@thomasfosterau/effect-biz/service/RoutingRules";
 *
 * const french = Queue.QueueId.make("0190a6e4-1c2d-7abc-8def-000000000001");
 * const everybody = Queue.QueueId.make("0190a6e4-1c2d-7abc-8def-000000000002");
 * const rules = [
 *   new RoutingRules.Rule({
 *     id: RoutingRules.RuleId.make("0190a6e4-1c2d-7abc-8def-000000000003"),
 *     name: "In French",
 *     when: { languages: ["fr"] },
 *     queueId: french,
 *   }),
 * ];
 *
 * const route = RoutingRules.queueFor(
 *   { rules, defaultQueueId: Option.some(everybody) },
 *   {
 *     category: Option.none(),
 *     channel: "web",
 *     priority: "normal",
 *     language: Option.some("fr-CA"),
 *     customerGroup: Option.none(),
 *   },
 * );
 * console.log(Option.map(route, ({ queueId }) => queueId === french)); // Some(true)
 * ```
 */
export const queueFor = (
  { rules, defaultQueueId }: Pick<RoutingRules, "rules" | "defaultQueueId">,
  facts: Facts,
): Option.Option<Route> =>
  Option.orElse(
    Option.map(
      Array.findFirst(rules, ({ when }) => fits(when, facts)),
      ({ id, queueId }): Route => ({ queueId, ruleId: Option.some(id) }),
    ),
    () => Option.map(defaultQueueId, (queueId): Route => ({ queueId, ruleId: Option.none() })),
  );
