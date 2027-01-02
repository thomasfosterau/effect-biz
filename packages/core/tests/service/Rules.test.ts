import { it } from "@effect/vitest";
import * as Aggregate from "@thomasfosterau/effect-domain/Aggregate";
import * as Decision from "@thomasfosterau/effect-domain/Decision";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import { describe, expect } from "vite-plus/test";
import * as Audit from "../../src/Audit.ts";
import * as Actor from "../../src/Actor.ts";
import { fieldsOf } from "../../src/internal/copying.ts";
import * as Party from "../../src/party/Party.ts";
import type * as TimelineSource from "../../src/party/TimelineSource.ts";
import * as PersonalData from "../../src/PersonalData.ts";
import * as BusinessHours from "../../src/service/BusinessHours.ts";
import * as Clocks from "../../src/service/internal/clocks.ts";
import * as Scope from "../../src/service/internal/scope.ts";
import * as Commands from "../../src/service/internal/commands.ts";
import * as Views from "../../src/service/internal/views.ts";
import * as Queue from "../../src/service/Queue.ts";
import * as ResponseClock from "../../src/service/ResponseClock.ts";
import * as ResponseTargets from "../../src/service/ResponseTargets.ts";
import * as Ticket from "../../src/service/Ticket.ts";
import * as TicketAttachment from "../../src/service/TicketAttachment.ts";
import { sampleOf } from "../provider.fixtures.ts";
import { tenant } from "./Api.fixtures.ts";

const partyId = (last: number) => Party.PartyId.make(`0190a6e4-1c2d-7abc-8def-0000000000d${last}`);
const messageId = Ticket.TicketMessageId.make("0190a6e4-1c2d-7abc-8def-0000000000e1");
const at = DateTime.makeUnsafe("2026-03-02T09:00:00Z");
const minutesOn = (minutes: number) => DateTime.add(at, { minutes });

const guest = new Ticket.GuestContact({ email: "pat@example.com", name: Option.some("Pat") });
const fromGuest = new Ticket.GuestRequester({ guest });
const fromParty = (id: Party.PartyId) =>
  new Ticket.PartyRequester({ partyId: id, guest: Option.none() });
const article = new Ticket.ArticleRef({
  source: "pulpit",
  type: "help-article",
  id: "reset",
  locale: Option.none(),
});
const viewed = new Ticket.ArticleLink({
  article,
  relation: "viewed-before",
  messageId: Option.none(),
});
const sent = new Ticket.ArticleLink({
  article,
  relation: "sent-by-agent",
  messageId: Option.some(messageId),
});

/** An open ticket, with what a case needs of it. */
const ticketWith = Effect.fnUntraced(function* (wanted: Partial<Ticket.Ticket>) {
  return new Ticket.Ticket({
    ...fieldsOf(yield* sampleOf(Ticket.Ticket)),
    status: "open",
    requester: fromGuest,
    organisationId: Option.none(),
    queueId: Option.none(),
    assignee: Option.none(),
    articles: [],
    records: Option.none(),
    clocks: Option.none(),
    dueAt: Option.none(),
    alertAt: Option.none(),
    rating: Option.none(),
    milestones: [],
    lastMilestoneAt: at,
    lastMessageAt: at,
    extensions: {},
    ...wanted,
    audit: yield* Audit.created,
  });
});

/** Runs commands on a ticket in turn, and gives what it became and the events they recorded. */
const after = Effect.fnUntraced(function* (
  wanted: Partial<Ticket.Ticket>,
  ...commands: ReadonlyArray<Commands.Command>
) {
  const ticket = yield* ticketWith(wanted);
  const start = () => ({
    state: Commands.entity.toInstance(ticket, tenant),
    events: Array.empty<string>(),
  });
  const { state, events } = yield* Effect.reduce(commands, start, (current, command) =>
    Effect.map(
      Aggregate.decide(Commands.aggregate, ticket.id, command, Option.some(current.state), {
        at,
        actor: Option.some("test"),
        tenant: Option.some(tenant),
      }),
      (decision) =>
        Decision.isUnchanged(decision)
          ? current
          : {
              state: decision.state,
              events: Array.appendAll(
                current.events,
                Array.map(decision.events, ({ _tag }) => _tag.replace("service.ticket.", "")),
              ),
            },
    ),
  );

  return { ticket: Commands.entity.fromInstance(state, 2n), events };
});

const setTo = (status: Ticket.Status, minutes = 0) =>
  new Commands.SetStatus({ status, at: minutesOn(minutes), holidays: [] });
const replyBy = (by: Ticket.Side, minutes = 0, articles: ReadonlyArray<Ticket.ArticleRef> = []) =>
  new Commands.Reply({ messageId, by, at: minutesOn(minutes), articles, holidays: [] });
const milestonesOf = ({ milestones }: Ticket.Ticket) =>
  Array.map(milestones, ({ milestone }) => milestone);

/** Something to aim for from when a ticket is opened, in the working hours of a Monday. */
const aimFor = (firstResponse: number): Clocks.Aim => ({
  target: Option.some(
    new ResponseTargets.Target({
      id: ResponseClock.TargetId.make("0190a6e4-1c2d-7abc-8def-0000000000f2"),
      name: "Everything",
      when: {},
      firstResponse: Option.some(firstResponse),
      resolution: Option.none(),
      warnBefore: Option.some(15),
      escalateTo: Option.none(),
    }),
  ),
  calendar: new BusinessHours.Calendar({
    hours: new BusinessHours.BusinessHours({
      timeZone: "UTC",
      openings: [new BusinessHours.Opening({ day: 1, from: "09:00", to: "17:00" })],
      holidays: Option.none(),
    }),
    holidays: [],
  }),
  at,
});

const refused = Effect.fnUntraced(function* (
  wanted: Partial<Ticket.Ticket>,
  command: Commands.Command,
) {
  const refusal = yield* Effect.flip(after(wanted, command));

  return Match.value(refusal).pipe(
    Match.tag("InvalidTransition", ({ from, command: named }) => [from, named]),
    Match.tag("BusinessRuleViolation", ({ code }) => [code]),
    Match.orElse(({ _tag }) => [_tag]),
  );
});

describe("a ticket", () => {
  it.effect("goes where a reply takes it", () =>
    Effect.gen(function* () {
      const asked = yield* after({ articles: [viewed] }, replyBy("staff", 5, [article, article]));
      expect(asked.ticket.status).toBe("waiting-on-customer");
      expect(asked.ticket.lastMessageAt).toEqual(minutesOn(5));
      expect(asked.ticket.articles).toEqual([viewed, sent]);
      expect(asked.events).toEqual(["replied"]);

      const told = yield* after({ status: "resolved" }, replyBy("staff"));
      expect([told.ticket.status, told.ticket.milestones]).toEqual(["resolved", []]);

      const back = yield* after({ status: "resolved" }, replyBy("customer"));
      expect([back.ticket.status, milestonesOf(back.ticket)]).toEqual(["open", ["reopened"]]);
      expect(back.events).toEqual(["replied", "reopened"]);

      expect(yield* refused({ status: "closed" }, replyBy("customer"))).toEqual([
        "closed",
        "reply",
      ]);
    }).pipe(Actor.withActor(Actor.system("test"))),
  );

  it.effect("has a timeline that never runs backwards, whatever the clocks say", () =>
    Effect.gen(function* () {
      const { ticket, events } = yield* after(
        {},
        setTo("waiting-on-customer"),
        setTo("resolved", 10),
        setTo("resolved", 11),
        setTo("closed", 5),
        setTo("open", 20),
      );
      expect(milestonesOf(ticket)).toEqual(["resolved", "closed", "reopened"]);
      expect(Array.map(ticket.milestones, (reached) => reached.at)).toEqual([
        minutesOn(10),
        minutesOn(10),
        minutesOn(20),
      ]);
      expect(ticket.lastMilestoneAt).toEqual(minutesOn(20));
      expect(events).toEqual(["status-changed", "resolved", "closed", "reopened"]);
    }).pipe(Actor.withActor(Actor.system("test"))),
  );

  it.effect("names the command that its status refuses", () =>
    Effect.gen(function* () {
      const refusals = yield* Effect.all(
        [
          refused({ status: "open" }, setTo("closed")),
          refused({ status: "closed" }, setTo("resolved")),
          refused({ status: "resolved" }, setTo("waiting-on-customer")),
        ],
        { concurrency: 1 },
      );
      expect(refusals).toEqual([
        ["open", "close"],
        ["closed", "resolve"],
        ["resolved", "wait"],
      ]);
    }).pipe(Actor.withActor(Actor.system("test"))),
  );

  it.effect("records only what a command changed", () =>
    Effect.gen(function* () {
      const assignee = Option.some({ type: "User", id: "ana" });
      const update = new Commands.Update({
        input: {
          subject: "Locked out",
          extensions: { plan: "gold" },
          removeExtensions: ["region"],
        },
        publishable: {},
        aim: Option.none(),
        holidays: [],
      });
      const { ticket, events } = yield* after(
        { subject: "Help", extensions: { region: "vic", tier: "a" } },
        update,
        update,
        new Commands.Assign({ assignee }),
        new Commands.Assign({ assignee }),
        new Commands.LinkArticle({ link: viewed }),
        new Commands.LinkArticle({ link: viewed }),
        new Commands.LinkRequester({ partyId: partyId(1) }),
        new Commands.LinkRequester({ partyId: partyId(1) }),
        new Commands.LinkRequester({ partyId: partyId(2) }),
      );
      expect(ticket.subject).toBe("Locked out");
      expect(ticket.extensions).toEqual({ plan: "gold", tier: "a" });
      expect(ticket.requester).toEqual(
        new Ticket.PartyRequester({ partyId: partyId(2), guest: Option.some(guest) }),
      );
      expect(events).toEqual([
        "updated",
        "assigned",
        "article-linked",
        "requester-linked",
        "requester-linked",
      ]);
      const linking = new Commands.LinkRequester({ partyId: partyId(2) });
      expect(yield* refused({ requester: fromParty(partyId(1)) }, linking)).toEqual([
        "service.requester-fixed",
      ]);
    }).pipe(Actor.withActor(Actor.system("test"))),
  );

  it.effect("changes hands with its queue only when somebody else is to have it", () =>
    Effect.gen(function* () {
      const queueId = Queue.QueueId.make("0190a6e4-1c2d-7abc-8def-0000000000f1");
      const assignee = Option.some({ type: "User", id: "ana" });
      const enqueue = new Commands.Enqueue({ queueId, ruleId: Option.none(), assignee });
      const moved = yield* after({}, enqueue, enqueue);
      expect(moved.events).toEqual(["queued", "assigned"]);
      expect([moved.ticket.queueId, moved.ticket.assignee]).toEqual([
        Option.some(queueId),
        assignee,
      ]);
      expect((yield* after({ assignee }, enqueue)).events).toEqual(["queued"]);
    }).pipe(Actor.withActor(Actor.system("test"))),
  );

  it.effect("tells of a missed target once, and goes to the queue that looks after it", () =>
    Effect.gen(function* () {
      const queueId = Queue.QueueId.make("0190a6e4-1c2d-7abc-8def-0000000000f1");
      const escalation = Option.some(
        new Commands.Enqueue({ queueId, ruleId: Option.none(), assignee: Option.none() }),
      );
      const told = (minutes: number) =>
        new Commands.Announce({ at: minutesOn(minutes), escalation });
      const clocks = Clocks.start(aimFor(60));

      const early = yield* after({ clocks }, told(30));
      expect([early.events, early.ticket.queueId]).toEqual([[], Option.none()]);

      const late = yield* after({ clocks }, told(50), told(50), told(300), told(600));
      expect(late.events).toEqual(["target-near", "queued", "target-missed"]);
      expect(late.ticket.queueId).toEqual(Option.some(queueId));
    }).pipe(Actor.withActor(Actor.system("test"))),
  );

  it.effect("is given another target only while it is not finished, and only if it differs", () =>
    Effect.gen(function* () {
      const clocks = Clocks.start(aimFor(60));
      const retarget = (firstResponse: number) =>
        new Commands.Retarget({ aim: new Commands.Aim(aimFor(firstResponse)), holidays: [] });

      const longer = yield* after({ clocks }, retarget(60), retarget(120), retarget(120));
      expect(longer.events).toEqual(["retargeted"]);
      expect(longer.ticket.dueAt).toEqual(Option.some(minutesOn(120)));
      expect((yield* after({ clocks, status: "resolved" }, retarget(120))).events).toEqual([]);
    }).pipe(Actor.withActor(Actor.system("test"))),
  );

  it.effect("is rated by its requester alone, whatever a policy let through", () =>
    Effect.gen(function* () {
      const requester = fromParty(partyId(1));
      const rateAs = (by: Option.Option<Party.PartyId>, comment: Option.Option<string>) =>
        new Commands.Rate({
          rating: new Ticket.Rating({ score: 2, comment, ratedAt: minutesOn(5) }),
          by,
        });
      const own = rateAs(Option.some(partyId(1)), Option.some("Slow"));
      const { ticket, events } = yield* after(
        { status: "resolved", requester },
        own,
        own,
        rateAs(Option.none(), Option.none()),
      );
      expect(events).toEqual(["rated", "rated"]);
      expect(ticket.rating).toEqual(Option.some(rateAs(Option.none(), Option.none()).rating));
      const other = rateAs(Option.some(partyId(2)), Option.none());
      expect(yield* refused({ status: "resolved", requester }, other)).toEqual([
        "service.not-the-requester",
      ]);
      // A guest's ticket is no party's.
      expect(yield* refused({ status: "resolved" }, own)).toEqual(["service.not-the-requester"]);
      expect(yield* refused({ status: "closed", requester }, own)).toEqual(["closed", "rate"]);
    }).pipe(Actor.withActor(Actor.system("test"))),
  );

  it.effect("names each record once, and keeps those that were started from it", () =>
    Effect.gen(function* () {
      const order = { type: "SalesOrder", id: "1" };
      const back = { type: "SalesReturn", id: "2" };
      const link = (record: TimelineSource.RecordRef, startedFrom?: TimelineSource.RecordRef) =>
        new Commands.LinkRecord({
          link: new Ticket.RecordLink({ record, startedFrom: Option.fromUndefinedOr(startedFrom) }),
        });
      const unlink = (record: TimelineSource.RecordRef) => new Commands.UnlinkRecord({ record });
      const { ticket, events } = yield* after(
        {},
        link(order),
        link(order),
        // Another system's has the same id, and is another record.
        link({ ...order, system: "shopify" }),
        link(back, order),
        unlink(order),
        unlink(order),
      );
      expect(events).toEqual([
        "record-linked",
        "record-linked",
        "record-linked",
        "record-unlinked",
      ]);
      expect(Array.map(Ticket.recordsOf(ticket), ({ record }) => record)).toEqual([
        { ...order, system: "shopify" },
        back,
      ]);
      const { records } = (yield* after({}, link(order), unlink(order))).ticket;
      expect(records).toEqual(Option.none());
      expect(yield* refused({ records: ticket.records }, unlink(back))).toEqual([
        "service.record-started",
      ]);
    }).pipe(Actor.withActor(Actor.system("test"))),
  );

  it.effect("names the survivor of a merge wherever it named one of the merged", () =>
    Effect.gen(function* () {
      const merge = new Commands.Repoint({ mergedIds: [partyId(1)], survivorId: partyId(3) });
      const named = { requester: fromParty(partyId(2)), organisationId: Option.some(partyId(1)) };
      const { ticket, events } = yield* after(named, merge, merge);
      expect(ticket.requester).toEqual(fromParty(partyId(2)));
      expect(ticket.organisationId).toEqual(Option.some(partyId(3)));
      expect(events).toEqual(["repointed"]);
      expect((yield* after({}, merge)).events).toEqual([]);
    }).pipe(Actor.withActor(Actor.system("test"))),
  );

  it.effect("shows its customer and the policies only what is theirs to know", () =>
    Effect.gen(function* () {
      const plain = yield* ticketWith({});
      expect(Record.keys(Scope.entityOf(plain).attributes)).toEqual([
        "status",
        "channel",
        "priority",
      ]);
      const full = yield* ticketWith({
        requester: fromParty(partyId(1)),
        organisationId: Option.some(partyId(2)),
        assignee: Option.some({ type: "User", id: "ana" }),
      });
      expect(Record.keys(Scope.entityOf(full).attributes)).toEqual([
        "requester",
        "organisation",
        "assignee",
        "status",
        "channel",
        "priority",
      ]);
      expect(Views.ticketView(full).requesterId).toEqual(Option.some(partyId(1)));
      const message = yield* sampleOf(Ticket.MessageWithAttachments);
      expect(Views.messageView(message).sentAt).toEqual(message.audit.createdAt);
    }).pipe(Actor.withActor(Actor.system("test"))),
  );

  it("marks what a customer wrote, and how to reach a guest, as personal data", () => {
    const personal = Record.filter(
      {
        subject: Ticket.Ticket.fields.subject,
        requester: Ticket.Ticket.fields.requester,
        body: Ticket.TicketMessage.fields.body,
        email: Ticket.GuestContact.fields.email,
        name: Ticket.GuestContact.fields.name,
      },
      (schema) => !PersonalData.isPersonal(schema),
    );
    expect(Record.keys(personal)).toEqual([]);
  });
});

describe("the files of a message", () => {
  const file = (contentType: string, size = 1) => ({
    name: "a",
    contentType,
    content: new Uint8Array(size),
  });

  it.effect("are refused for every reason at once", () =>
    Effect.gen(function* () {
      const rule = { maxFiles: 1, maxBytes: 3, contentTypes: ["text/plain"] };
      yield* TicketAttachment.check(rule, [file("Text/Plain; charset=utf-8", 3)]);
      yield* TicketAttachment.check(rule);
      const { issues } = yield* Effect.flip(
        TicketAttachment.check(rule, [file("text/plain", 3), file("text/html")]),
      );
      expect(Array.map(issues, ({ path, message }) => [path.join("."), message])).toEqual([
        ["attachments", "Expected at most 1 files, got 2"],
        ["attachments", "Expected at most 3 bytes in all, got 4"],
        ["attachments.1.contentType", "Files of this type are not taken"],
      ]);
    }),
  );
});
