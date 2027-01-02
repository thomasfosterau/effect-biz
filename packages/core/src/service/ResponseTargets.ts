/**
 * How long staff have to answer a company's tickets and to resolve them: its
 * business hours, and its targets, tried in their order.
 *
 * {@link targetFor} says which a ticket has, and reads nothing. They are
 * written only through `./TicketTargets`.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as Id from "../Id.js";
import * as Tenancy from "../Tenancy.js";
import * as BusinessHours from "./BusinessHours.js";
import * as Queue from "./Queue.js";
import * as ResponseClock from "./ResponseClock.js";
import * as Ticket from "./Ticket.js";

/** The kind of entity a company's targets are: what errors, events and policies name. */
export const ENTITY = "TicketTargets";

/** The id of a company's targets, as a whole. */
export const TargetsId = Id.make("TicketTargetsId");

/** The id of a company's targets, as a whole. */
export type TargetsId = typeof TargetsId.Type;

const Text = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(200));

/** What a target asks of a ticket: each condition given must hold. With none, every ticket fits. */
export const Conditions = Schema.Struct({
  /** Its priority is one of these. */
  priorities: Schema.optionalKey(Schema.NonEmptyArray(Ticket.Priority)),
  /** The customer's profile with the company puts them in one of these groups. A guest is in none. */
  customerGroups: Schema.optionalKey(Schema.NonEmptyArray(Text).check(Schema.isMaxLength(100))),
});

/** What a target asks of a ticket. */
export type Conditions = typeof Conditions.Type;

/** How long staff have for the tickets that fit. */
export class Target extends Schema.Class<Target, { readonly brand: unique symbol }>(
  "@effect-biz/service/ResponseTargets/Target",
)({
  /** Its id. */
  id: ResponseClock.TargetId,
  /** What staff call it. */
  name: Text,
  /** Which tickets it is for. */
  when: Conditions,
  /** The working time until staff first answer. */
  firstResponse: Schema.OptionFromNullOr(ResponseClock.Minutes),
  /** The working time until the ticket is resolved, less what it waits on the customer. */
  resolution: Schema.OptionFromNullOr(ResponseClock.Minutes),
  /** How long before either is up staff are warned. */
  warnBefore: Schema.OptionFromNullOr(ResponseClock.Minutes),
  /** The queue that a ticket goes to when either is missed. */
  escalateTo: Schema.OptionFromNullOr(Queue.QueueId),
}) {}

const maxTargets = Schema.isMaxLength(100);

/** A company's targets. */
export class ResponseTargets extends Schema.Class<
  ResponseTargets,
  { readonly brand: unique symbol }
>("@effect-biz/service/ResponseTargets/ResponseTargets")({
  /** Its id. */
  id: TargetsId,
  /** The company, which has one of these. */
  companyId: Tenancy.CompanyId,
  /** When its staff work. */
  hours: BusinessHours.BusinessHours,
  /** The targets: the first that a ticket fits is its own. */
  targets: Schema.Array(Target).check(maxTargets),
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/** A warning that comes before either of a target's times is up, and after they start. */
const isWarnable = ({
  firstResponse,
  resolution,
  warnBefore,
}: {
  readonly firstResponse?: ResponseClock.Minutes;
  readonly resolution?: ResponseClock.Minutes;
  readonly warnBefore?: ResponseClock.Minutes;
}): boolean =>
  warnBefore === undefined ||
  Array.every([firstResponse, resolution], (time) => time === undefined || warnBefore < time);

/** A target as a command gives it. One with neither time is for tickets that have no target. */
export const TargetInput = Schema.Struct({
  /** The target it was, for one that stays; a new one has none. */
  id: Schema.optionalKey(ResponseClock.TargetId),
  /** What staff call it. */
  name: Text,
  /** Which tickets it is for. */
  when: Conditions,
  /** The working minutes until staff first answer. */
  firstResponse: Schema.optionalKey(ResponseClock.Minutes),
  /** The working minutes until the ticket is resolved. */
  resolution: Schema.optionalKey(ResponseClock.Minutes),
  /** How many working minutes before either is up staff are warned. */
  warnBefore: Schema.optionalKey(ResponseClock.Minutes),
  /** The queue that a ticket goes to when either is missed. */
  escalateTo: Schema.optionalKey(Queue.QueueId),
}).check(
  Schema.makeFilter(isWarnable, {
    identifier: "TicketTargetInput",
    title: "Response target",
    description: "How long staff have for some tickets",
    expected: "a warning shorter than each of its times",
  }),
);

/** A target as a command gives it. */
export type TargetInput = typeof TargetInput.Type;

/** The longest a target may be, in weeks of the company's hours: no due time is further off. */
const MAX_WEEKS = 52;

const isWithinYear = ({
  hours,
  targets,
}: {
  readonly hours: BusinessHours.BusinessHours;
  readonly targets: ReadonlyArray<Pick<TargetInput, "firstResponse" | "resolution">>;
}): boolean => {
  const longest = MAX_WEEKS * BusinessHours.weeklyMinutes(hours);
  return Array.every(
    targets,
    ({ firstResponse = 0, resolution = 0 }) => Math.max(firstResponse, resolution) <= longest,
  );
};

/** A company's hours and targets, in place of those it has. */
export const ConfigureInput = Schema.Struct({
  /** When its staff work. */
  hours: BusinessHours.BusinessHours,
  /** Every target, in order. */
  targets: Schema.Array(TargetInput).check(maxTargets),
}).check(
  Schema.makeFilter(isWithinYear, {
    identifier: "ConfigureTicketTargets",
    title: "Response targets",
    description: "A company's hours and targets",
    expected: "targets of no more than a year of the hours",
  }),
);

/** A company's hours and targets. */
export type ConfigureInput = typeof ConfigureInput.Type;

/** What the targets know of a ticket. */
export interface Facts extends Pick<Ticket.Ticket, "priority"> {
  /** The group that the customer's profile with the company puts them in. */
  readonly customerGroup: Option.Option<string>;
}

/** The target of a ticket: the first that it fits, if any. */
export const targetFor = (
  targets: ReadonlyArray<Target>,
  { priority, customerGroup }: Facts,
): Option.Option<Target> =>
  Array.findFirst(
    targets,
    ({ when: { priorities, customerGroups } }) =>
      (priorities === undefined || Array.contains(priorities, priority)) &&
      (customerGroups === undefined ||
        Option.exists(customerGroup, (group) => Array.contains(customerGroups, group))),
  );
