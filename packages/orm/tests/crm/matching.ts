/** What each `find` of the CRM must agree with: the conditions of its query, on an entity. */
import type * as Activity from "@thomasfosterau/effect-biz/crm/Activity";
import * as Lead from "@thomasfosterau/effect-biz/crm/Lead";
import type * as Opportunity from "@thomasfosterau/effect-biz/crm/Opportunity";
import { LeadCommands } from "@thomasfosterau/effect-biz/crm/ProviderInternal";
import * as PartyRepository from "@thomasfosterau/effect-biz/party/PartyRepository";
import * as TimelineSource from "@thomasfosterau/effect-biz/party/TimelineSource";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

/** Whether what a query asks for, if anything, holds. */
const holds = <A>(asked: Option.Option<A>, meets: (value: A) => boolean) =>
  Option.match(asked, { onNone: () => true, onSome: meets });

/**
 * Whether a lead meets the conditions a `LeadQuery` adds to core's
 * `Query`, and its `search`. What every implementation's `find` must agree with.
 */
export const isLeadOf = (lead: Lead.Lead, query: Lead.LeadQuery): boolean =>
  LeadCommands.searchText(lead).includes((query.search ?? "").trim().toLowerCase()) &&
  holds(Option.fromUndefinedOr(query.email), (email) =>
    Option.exists(
      lead.email,
      (each) => LeadCommands.emailKey(each) === LeadCommands.emailKey(email),
    ),
  ) &&
  holds(Option.fromUndefinedOr(query.phone), (phone) =>
    Option.exists(
      lead.phone,
      (each) => PartyRepository.phoneKey(each) === PartyRepository.phoneKey(phone),
    ),
  ) &&
  holds(Option.fromUndefinedOr(query.owner), ({ type, id }) =>
    Option.exists(lead.owner, (each) => each.type === type && each.id === id),
  ) &&
  holds(Option.fromUndefinedOr(query.party), (id) =>
    Option.exists(
      lead.conversion,
      ({ partyId, contactId }) => partyId === id || Option.contains(contactId, id),
    ),
  ) &&
  holds(Option.fromUndefinedOr(query.isOpen), (isOpen) => Lead.isOpen(lead) === isOpen);

/**
 * Whether an activity meets the conditions an `ActivityQuery` adds to
 * core's `Query`. What every implementation's `find` must agree with.
 */
export const isActivityOf = (activity: Activity.Activity, query: Activity.ActivityQuery): boolean =>
  holds(Option.fromUndefinedOr(query.partyIds), (ids) =>
    Array.some(activity.partyIds, (id) => ids.includes(id)),
  ) &&
  holds(Option.fromUndefinedOr(query.assignee), ({ type, id }) =>
    Option.exists(activity.assignee, (each) => each.type === type && each.id === id),
  ) &&
  holds(Option.fromUndefinedOr(query.relatedTo), (record) =>
    Array.some(activity.relatedTo, (each) => TimelineSource.isSameRecord(each, record)),
  ) &&
  holds(Option.fromUndefinedOr(query.dueBefore), (time) =>
    Option.exists(activity.dueAt, DateTime.isLessThan(time)),
  ) &&
  holds(Option.fromUndefinedOr(query.remindBy), (time) =>
    Option.exists(activity.remindAt, DateTime.isLessThanOrEqualTo(time)),
  );

/**
 * Whether an opportunity meets the conditions an `OpportunityQuery`
 * adds to core's `Query`. What every implementation's `find` must agree with.
 */
export const isOpportunityOf = (
  { partyId, contactId, owner, closeOn, stageId, lastActivityAt }: Opportunity.Opportunity,
  query: Opportunity.OpportunityQuery,
): boolean =>
  holds(Option.fromUndefinedOr(query.partyIds), (ids) =>
    Array.some(ids, (id) => partyId === id || Option.contains(contactId, id)),
  ) &&
  holds(Option.fromUndefinedOr(query.owners), (owners) =>
    Option.exists(owner, ({ type, id }) =>
      Array.some(owners, (each) => each.type === type && each.id === id),
    ),
  ) &&
  holds(Option.fromUndefinedOr(query.closing), ({ from, to }) =>
    Option.exists(
      closeOn,
      (day) => (from === undefined || day >= from) && (to === undefined || day <= to),
    ),
  ) &&
  holds(Option.fromUndefinedOr(query.inactive), (inactive) =>
    Array.some(
      inactive,
      (each) => each.stageId === stageId && DateTime.isLessThan(lastActivityAt, each.before),
    ),
  );
