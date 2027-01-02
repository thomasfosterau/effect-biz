/**
 * The reports of support: how many response targets were met and missed
 * ({@link Targets}).
 *
 * {@link TicketReports} answers them for staff. {@link projectTargets} is the
 * subscriber that keeps their facts, in the store of a provider
 * ({@link TicketReportStore}).
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import * as CalendarDate from "../CalendarDate.js";
import * as Company from "../Company.js";
import type { CallContext } from "../internal/crud.js";
import { authorizing, dateAt } from "../internal/service.js";
import type * as Page from "../Page.js";
import * as Report from "../Report.js";
import type * as Subscriber from "../Subscriber.js";
import type * as Tenancy from "../Tenancy.js";
import * as Queue from "./Queue.js";
import * as ResponseClock from "./ResponseClock.js";
import * as Ticket from "./Ticket.js";
import * as TicketEvent from "./TicketEvent.js";
import * as Tickets from "./Tickets.js";

/** The entity type of these reports in policies. */
export const ENTITY = "TicketReport";

const verbs = ["read"] as const;

/** The actions of the service, on `TicketReport::"<the report's name>"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"ticket-report", (typeof verbs)[number]> =
  Authorization.catalogue({ resource: "ticket-report", entityType: ENTITY, verbs });

/** A month: `"2027-01"`. */
export const Month = Schema.String.check(Schema.isPattern(/^\d{4}-(0[1-9]|1[0-2])$/)).annotate({
  identifier: "TicketReportMonth",
  title: "Month",
  description: "A month, as its year and number",
  examples: ["2027-01"],
});

/** A month: `"2027-01"`. */
export type Month = typeof Month.Type;

/** The queue of a ticket, or `"none"`. */
export const QueueOrNone = Schema.Union([Queue.QueueId, Schema.Literal("none")]);

/** The queue of a ticket, or `"none"`. */
export type QueueOrNone = typeof QueueOrNone.Type;

/** Whether a target was met. */
export const Outcome = Schema.Literals(["met", "missed"]);

/** Whether a target was met. */
export type Outcome = typeof Outcome.Type;

/**
 * The response targets that were met and missed: one of each ticket for its
 * first answer, and one for its resolution. A target that is still open is
 * not there, and nor is the resolution of a ticket that was opened again in
 * time.
 *
 * The day is the one it was met, or that it was due where it was missed,
 * where the company is. The queue and the priority are those the ticket has
 * now.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema";
 * import * as Report from "@thomasfosterau/effect-biz/Report";
 * import * as TicketReports from "@thomasfosterau/effect-biz/service/TicketReports";
 *
 * // How each queue did with its first answers in January.
 * const isRequest = Schema.is(Schema.toEncoded(Report.requestOf(TicketReports.Targets)));
 * console.log(
 *   isRequest({
 *     companyId: "0190a6e4-1c2d-7abc-8def-0123456789ab",
 *     dimensions: ["queue", "outcome"],
 *     measures: ["targets"],
 *     in: { kind: ["first-response"], month: ["2027-01"] },
 *   }),
 * ); // true
 * ```
 */
export const Targets = /* @__PURE__ */ Report.make("service.targets", {
  dimensions: {
    /** The day it was met, or was due. */
    day: CalendarDate.CalendarDate,
    /** The month of that day. */
    month: Month,
    /** Whether it was for the first answer or the resolution. */
    kind: ResponseClock.Kind,
    /** Whether it was met. */
    outcome: Outcome,
    /** The ticket's priority. */
    priority: Ticket.Priority,
    /** The ticket's queue. */
    queue: QueueOrNone,
  },
  measures: {
    /** How many there were. */
    targets: Report.count,
  },
});

/** The response targets that were met and missed. */
export type Targets = typeof Targets;

/** When a clock's target was met or missed, if it has been. */
const settledAt = ({ missedAt, doneAt }: ResponseClock.Clock): Option.Option<DateTime.Utc> =>
  Option.orElse(missedAt, () => doneAt);

/** What a ticket adds to {@link Targets}. */
const targetFactsOf = Effect.fnUntraced(function* (
  company: Company.Company,
  { clocks, priority, queueId }: Ticket.Ticket,
) {
  const settled = Array.getSomes(
    Array.map(Array.flatMap(Option.toArray(clocks), ResponseClock.entries), ([kind, clock]) =>
      Option.all({
        kind: Option.some(kind),
        outcome: ResponseClock.outcomeOf(clock),
        at: settledAt(clock),
      }),
    ),
  );
  return yield* Effect.forEach(
    settled,
    ({ kind, outcome, at }) =>
      Effect.map(dateAt(company, at), (day): Report.Fact<Targets> => ({
        day,
        month: day.slice(0, 7),
        kind,
        outcome,
        priority,
        queue: Option.getOrElse(queueId, () => "none" as const),
      })),
    { concurrency: 1 },
  );
});

/** What keeps the facts of these reports. It authorises nobody: never serve it. */
export class TicketReportStore extends Context.Service<
  TicketReportStore,
  { readonly targets: Report.Store<Targets> }
>()("@effect-biz/service/TicketReports/TicketReportStore") {}

/** What a report is refused with. */
type ReportError = BizError.ValidationError | BizError.Forbidden | BizError.Unavailable;

/** The reports' shape. */
export interface Service {
  /** How many of a company's response targets were met and missed: see {@link Targets}. */
  readonly targets: <
    const K extends Report.DimensionOf<Targets>,
    const L extends Report.MeasureOf<Targets>,
  >(
    request: Report.Request<Targets, K, L>,
  ) => Effect.Effect<Page.Page<Report.Row<Targets, K, L>>, ReportError, CallContext>;
}

/**
 * The reports of support.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect";
 * import type * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 * import * as TicketReports from "@thomasfosterau/effect-biz/service/TicketReports";
 *
 * export const missedByMonth = (companyId: Tenancy.CompanyId) =>
 *   TicketReports.TicketReports.use(({ targets }) =>
 *     Effect.map(
 *       targets({
 *         companyId,
 *         dimensions: ["month", "kind"],
 *         measures: ["targets"],
 *         in: { outcome: ["missed"] },
 *       }),
 *       ({ items }) => items,
 *     ),
 *   );
 *
 * console.log(TicketReports.actions.action("read")); // "ticket-report:read"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class TicketReports extends Context.Service<TicketReports, Service>()(
  "@effect-biz/service/TicketReports/TicketReports",
) {}

/** The reports, over what keeps their facts. */
export const layer: Layer.Layer<
  TicketReports,
  never,
  TicketReportStore | Auth.Authorizer.Authorizer
> = Layer.effect(
  TicketReports,
  Effect.gen(function* () {
    const store = yield* TicketReportStore;
    const authorize = authorizing(yield* Auth.Authorizer.Authorizer, actions);

    return {
      targets: Effect.fn("TicketReports.targets")(function* (request) {
        yield* authorize("read", Targets.name);

        return yield* store.targets.rows(yield* Report.check(Targets, request));
      }),
    };
  }),
);

/** The name of the subscriber of {@link Targets}, and of the system principal it reads tickets as. */
export const NAME = "service.project-targets";

/** What the projection of {@link Targets} asks the host for. */
type Needed = Company.CompanyRepository | Tickets.Tickets | TicketReportStore;

const targetsOfTicket = Effect.fnUntraced(function* (
  company: Company.Company,
  ticket: Ticket.Ticket,
) {
  return { id: ticket.id, facts: yield* targetFactsOf(company, ticket) };
});

const targets: Report.Projection<
  Targets,
  readonly [
    typeof TicketEvent.Updated,
    typeof TicketEvent.Replied,
    typeof TicketEvent.Queued,
    typeof TicketEvent.StatusChanged,
    typeof TicketEvent.Resolved,
    typeof TicketEvent.Closed,
    typeof TicketEvent.Reopened,
    typeof TicketEvent.TargetMissed,
    typeof TicketEvent.Retargeted,
  ],
  | Effect.Error<ReturnType<Tickets.Service["find"]>>
  | BizError.NotFound
  | BizError.BusinessRuleViolation,
  Needed
> = {
  name: NAME,
  events: [
    TicketEvent.Updated,
    TicketEvent.Replied,
    TicketEvent.Queued,
    TicketEvent.StatusChanged,
    TicketEvent.Resolved,
    TicketEvent.Closed,
    TicketEvent.Reopened,
    TicketEvent.TargetMissed,
    TicketEvent.Retargeted,
  ],
  store: Effect.map(TicketReportStore, (store) => store.targets),
  // The ticket is read, and not taken from the event, so that a rebuild writes the same.
  changed: Effect.fnUntraced(function* ({ payload: { ticketId } }) {
    const ticket = yield* Tickets.Tickets.use((tickets) => tickets.get(ticketId));
    const company = yield* Company.get(ticket.companyId);

    return { companyId: company.id, sources: [yield* targetsOfTicket(company, ticket)] };
  }, Auth.System.provide(NAME)),
  replay: Effect.fnUntraced(function* (companyId, page) {
    const company = yield* Company.get(companyId);
    const { items, nextCursor } = yield* Tickets.Tickets.use((tickets) =>
      tickets.find({ eq: { companyId }, archived: "include", sort: [{ field: "openedAt" }] }, page),
    );
    const sources = yield* Effect.forEach(items, (ticket) => targetsOfTicket(company, ticket), {
      concurrency: 1,
    });

    return { items: sources, nextCursor };
  }, Auth.System.provide(NAME)),
};

/**
 * The subscriber that writes the facts of {@link Targets}. It reads tickets
 * as the system principal {@link NAME}, which the host's policies let do
 * `ticket:read`, and `ticket:list` for {@link rebuildTargets}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect";
 * import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
 * import * as TicketReports from "@thomasfosterau/effect-biz/service/TicketReports";
 *
 * export const dispatcher = Effect.flatMap(TicketReports.projectTargets, (subscriber) =>
 *   Dispatcher.make([subscriber]),
 * );
 *
 * console.log(TicketReports.NAME); // "service.project-targets"
 * ```
 */
export const projectTargets: Effect.Effect<
  Subscriber.Subscriber,
  never,
  Subscriber.Requirements<Needed>
> = Report.subscriber(targets);

/**
 * Writes the facts of every ticket of a company again, as the system
 * principal {@link NAME}, and gives how many tickets there are. Tickets may
 * change meanwhile. Run it when the company's time zone changes.
 */
export const rebuildTargets = (companyId: Tenancy.CompanyId) => Report.rebuild(targets, companyId);
