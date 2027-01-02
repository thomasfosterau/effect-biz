/**
 * The canned response model: an answer that staff give often, with places for
 * what differs from ticket to ticket.
 *
 * {@link fillIn} writes what a ticket has in those places, and reads nothing. A
 * {@link CannedResponse} is written only through `./CannedResponses`.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Audit from "../Audit.js";
import * as BizError from "../BizError.js";
import * as Id from "../Id.js";
import type * as Query from "../Query.js";
import * as Tenancy from "../Tenancy.js";
import * as Queue from "./Queue.js";
import * as Ticket from "./Ticket.js";

/** The kind of entity a canned response is: what errors, events and policies name. */
export const ENTITY = "CannedResponse";

/** The id of a canned response. */
export const CannedResponseId = Id.make("CannedResponseId");

/** The id of a canned response. */
export type CannedResponseId = typeof CannedResponseId.Type;

/** What a body can have a place for, written `{{ticketNumber}}`: the ticket's number, and the name of whoever asked. */
export const Placeholder = Schema.Literals(["ticketNumber", "requesterName"]);

/** What a body can have a place for. */
export type Placeholder = typeof Placeholder.Type;

const isPlaceholder = Schema.is(Placeholder);

/** Anything that is written as a placeholder. */
const places = /\{\{([^{}]*)\}\}/g;

/** The names between double braces in a text, in order. */
const namesIn = (body: string): ReadonlyArray<string> =>
  Array.map(Array.fromIterable(body.matchAll(places)), ([, name = ""]) => name.trim());

/** Whether all that is written as a placeholder is one, and is closed. */
const isFillable = (body: string): boolean =>
  Array.every(namesIn(body), isPlaceholder) && !/\{\{|\}\}/.test(body.replace(places, ""));

const Name = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(200));

const Body = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.makeFilter(isFillable, {
    identifier: "CannedResponseBody",
    title: "Canned response",
    description: "A text with no placeholder but {{ticketNumber}} and {{requesterName}}",
    expected: "no placeholder but {{ticketNumber}} and {{requesterName}}",
  }),
);

/** An answer that staff give often. */
export class CannedResponse extends Schema.Class<CannedResponse, { readonly brand: unique symbol }>(
  "@effect-biz/service/CannedResponse/CannedResponse",
)({
  /** Its id. */
  id: CannedResponseId,
  /** The company whose staff give it. */
  companyId: Tenancy.CompanyId,
  /** What staff find it by. */
  name: Name,
  /** What it says, with its placeholders. */
  body: Body,
  /** The articles it sends. */
  articles: Schema.Array(Ticket.ArticleRef),
  /** The queues it is for; every one when there are none. */
  queueIds: Schema.Array(Queue.QueueId),
  /** Who created and last changed it, its version and archive state. */
  audit: Audit.AuditFields,
}) {}

/** What a new canned response is made of. */
export const CreateInput = Schema.Struct({
  /** What staff find it by. */
  name: Name,
  /** What it says, with its placeholders. */
  body: Body,
  /** The articles it sends: none by default. */
  articles: Schema.optionalKey(Schema.Array(Ticket.ArticleRef)),
  /** The queues it is for: every one by default. */
  queueIds: Schema.optionalKey(Schema.Array(Queue.QueueId)),
});

/** What a new canned response is made of. */
export type CreateInput = typeof CreateInput.Type;

/** What to change of a canned response; what is left out stays. */
export const UpdateInput = Schema.Struct({
  /** What staff find it by. */
  name: Schema.optionalKey(Name),
  /** What it says, with its placeholders. */
  body: Schema.optionalKey(Body),
  /** All the articles it sends. */
  articles: Schema.optionalKey(Schema.Array(Ticket.ArticleRef)),
  /** All the queues it is for. */
  queueIds: Schema.optionalKey(Schema.Array(Queue.QueueId)),
});

/** What to change of a canned response. */
export type UpdateInput = typeof UpdateInput.Type;

/** A query over canned responses: core's `Query`, whose `search` matches the name, and the queue they are for. */
export interface CannedResponseQuery extends Query.Query<CannedResponse> {
  /** Those for this queue, and those for every one. */
  readonly queue?: Queue.QueueId;
}

/** The ticket to fill a canned response in for, and what the ticket does not say. */
export const DraftInput = Schema.Struct({
  /** The ticket. */
  ticketId: Ticket.TicketId,
  /** What to call whoever asked, in place of the name the ticket has. */
  requesterName: Schema.optionalKey(Name),
});

/** The ticket to fill a canned response in for. */
export type DraftInput = typeof DraftInput.Type;

/** A canned response filled in: a reply that staff may change before they send it with `Tickets.reply`. */
export class Draft extends Schema.Class<Draft, { readonly brand: unique symbol }>(
  "@effect-biz/service/CannedResponse/Draft",
)({
  /** What it says. */
  body: Schema.String,
  /** The articles to send with it. */
  articles: Schema.Array(Ticket.ArticleRef),
}) {}

/** What there is for each placeholder. */
export type Values = { readonly [K in Placeholder]?: string };

/**
 * A canned response with its placeholders filled in. It fails with an issue
 * for each that there is no value for, named by the placeholder, so that none
 * is ever sent as it stands. A value is written as it is, even one that looks
 * like a placeholder.
 *
 * @example
 * ```ts
 * import { Result } from "effect";
 * import * as CannedResponse from "@thomasfosterau/effect-biz/service/CannedResponse";
 *
 * const thanks = { body: "Hi {{requesterName}}, we have your {{ticketNumber}}.", articles: [] };
 * const filled = CannedResponse.fillIn(thanks, { requesterName: "Sam", ticketNumber: "T-0042" });
 * console.log(Result.getOrThrow(filled).body); // "Hi Sam, we have your T-0042."
 *
 * // A guest who gave no name.
 * const missing = CannedResponse.fillIn(thanks, { ticketNumber: "T-0042" });
 * console.log(Result.isFailure(missing) && missing.failure.issues[0]?.path); // ["requesterName"]
 * ```
 */
export const fillIn = (
  { body, articles }: Pick<CannedResponse, "body" | "articles">,
  values: Values,
): Result.Result<Draft, BizError.ValidationError> => {
  const valueOf = (name: string) =>
    Option.liftPredicate(name, isPlaceholder).pipe(
      Option.flatMap((placeholder) => Option.fromUndefinedOr(values[placeholder])),
      Option.filter((value) => value.trim() !== ""),
    );
  const missing = Array.filter(Array.dedupe(namesIn(body)), (name) => Option.isNone(valueOf(name)));
  return Array.isReadonlyArrayNonEmpty(missing)
    ? Result.fail(
        new BizError.ValidationError({
          issues: Array.map(
            missing,
            (name) => new BizError.Issue({ path: [name], message: "There is nothing to put here" }),
          ),
        }),
      )
    : Result.succeed(
        new Draft({
          body: body.replace(places, (place, name: string) =>
            Option.getOrElse(valueOf(name.trim()), () => place),
          ),
          articles,
        }),
      );
};
