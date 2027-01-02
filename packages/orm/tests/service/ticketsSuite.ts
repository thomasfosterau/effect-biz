/** What the ticket services do, whatever stores the tickets: run on SQLite, on D1's batch commit and on Postgres. */
import { expect } from "vite-plus/test";
import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Attachments from "@thomasfosterau/effect-biz/Attachments";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import * as Activities from "@thomasfosterau/effect-biz/crm/Activities";
import * as Timeline from "@thomasfosterau/effect-biz/crm/Timeline";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import * as CustomerTickets from "@thomasfosterau/effect-biz/service/CustomerTickets";
import * as Queue from "@thomasfosterau/effect-biz/service/Queue";
import * as Queues from "@thomasfosterau/effect-biz/service/Queues";
import * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
import * as TicketTargets from "@thomasfosterau/effect-biz/service/TicketTargets";
import * as Tickets from "@thomasfosterau/effect-biz/service/Tickets";
import {
  as,
  configureTargets,
  asForm,
  asPrincipal,
  handleMerges,
  newOrganisation,
  newPerson,
  otherTenant,
  request,
  servicesOver,
  type Stores,
  takeEvents,
  TICKET_EVENTS,
  withCompany,
} from "./fixtures.ts";

/** An order, in whatever module holds it. */
const record = { type: "SalesOrder", id: "so-1" };

const article = new Ticket.ArticleRef({
  source: "pulpit",
  type: "help-article",
  id: "reset-password",
  locale: Option.some("en-AU"),
});

const guest = { ...request, email: "sam@example.com", name: "Sam" };

const bodies = ({ items }: { readonly items: ReadonlyArray<Ticket.TicketMessage> }) =>
  Array.map(items, ({ author, body }) => [Ticket.sideOf(author), body]);

const isInvalid = Schema.is(BizError.ValidationError);

/** A picture, as a sender gives it. */
const screenshot = {
  name: "screenshot.png",
  contentType: "image/png",
  content: Uint8Array.of(137, 80, 78, 71),
};

const log = { name: "sign-in.txt", contentType: "text/plain", content: Uint8Array.of(1, 2) };

/** The files on each of a page's messages, by name. */
const filesOn = ({
  items,
}: {
  readonly items: ReadonlyArray<Pick<Ticket.MessageWithAttachments, "attachments">>;
}) => Array.map(items, ({ attachments }) => Array.map(attachments, ({ name }) => name));

/** Where a run of the suite keeps its data, and what skips a case when that is not there. */
export interface Storage<E> {
  readonly name: string;
  readonly stores: Layer.Layer<Stores, E>;
  readonly guard?: (ctx: { readonly skip: (note?: string) => void }) => Effect.Effect<void>;
}

/** Registers every case over one storage, each with a store of its own. */
export const ticketsSuite = <Failure>(storage: Storage<Failure>): void => {
  const { stores, guard = () => Effect.void } = storage;
  const services = servicesOver(stores);
  const suite = (
    title: string,
    register: (
      test: <Refusal>(
        label: string,
        run: () => Effect.Effect<void, Refusal, Layer.Success<typeof services>>,
      ) => void,
    ) => void,
  ) =>
    layer(services, { buildPerTest: true })(`${title}, ${storage.name}`, (it) =>
      register((label, run) =>
        it.effect(label, (ctx) => Effect.andThen(guard(ctx), Effect.suspend(run))),
      ),
    );

  suite("Tickets", (test) => {
    test("opens, answers from both sides, resolves, reopens and closes, recording each step", () =>
      Effect.gen(function* () {
        const tickets = yield* Tickets.Tickets;
        const requesterId = yield* newPerson("Sam");
        const opened = yield* tickets.open({ ...request, requesterId, channel: "phone" });
        expect([opened.number, opened.status]).toEqual(["T-0001", "open"]);
        const { id } = opened;
        const statusOf = Effect.map(tickets.get(id), ({ status }) => status);
        yield* TestClock.adjust("1 minute");
        const answer = yield* tickets.reply(id, { body: "Try resetting it.", articles: [article] });
        const waiting = yield* tickets.get(id);
        expect(waiting.status).toBe("waiting-on-customer");
        expect(waiting.lastMessageAt).toEqual(answer.audit.createdAt);
        expect(waiting.articles).toEqual([
          new Ticket.ArticleLink({
            article,
            relation: "sent-by-agent",
            messageId: Option.some(answer.id),
          }),
        ]);
        yield* tickets.replyAsRequester(id, { body: "Still broken." });
        expect(yield* statusOf).toBe("open");
        yield* tickets.setStatus(id, "resolved");
        yield* tickets.reply(id, { body: "Fixed for everyone." });
        expect(yield* statusOf).toBe("resolved");
        yield* tickets.replyAsRequester(id, { body: "It is back." });
        expect(yield* statusOf).toBe("open");
        yield* tickets.setStatus(id, "resolved");
        yield* tickets.setStatus(id, "closed");
        yield* tickets.setStatus(id, "open");
        expect(bodies(yield* tickets.messages(id))).toEqual([
          ["customer", request.message],
          ["staff", "Try resetting it."],
          ["customer", "Still broken."],
          ["staff", "Fixed for everyone."],
          ["customer", "It is back."],
        ]);
        expect((yield* takeEvents).map(({ type }) => type.replace("service.ticket.", ""))).toEqual([
          "opened",
          "replied",
          "replied",
          "resolved",
          "replied",
          "replied",
          "reopened",
          "resolved",
          "closed",
          "reopened",
        ]);
      }).pipe(withCompany, as("ana")));

    test("refuses to skip a step, or to answer a closed ticket", () =>
      Effect.gen(function* () {
        const tickets = yield* Tickets.Tickets;
        const requesterId = yield* newPerson("Sam");
        const { id } = yield* tickets.open({ ...request, requesterId, channel: "web" });
        const refused = (command: string, from: Ticket.Status) =>
          new BizError.InvalidTransition({ entity: "Ticket", id, from, command });
        expect(yield* Effect.flip(tickets.setStatus(id, "closed"))).toEqual(
          refused("close", "open"),
        );
        yield* tickets.setStatus(id, "resolved");
        yield* tickets.setStatus(id, "closed");
        expect(yield* Effect.flip(tickets.replyAsRequester(id, { body: "Hello?" }))).toEqual(
          refused("reply", "closed"),
        );
        // The refused message was not stored either.
        expect((yield* tickets.messages(id)).items).toHaveLength(1);
        yield* tickets.addInternalNote(id, { body: "They wrote again." });
        expect((yield* tickets.get(id)).status).toBe("closed");
      }).pipe(withCompany, as("ana")));

    test("assigns, links articles and refuses a stale version, writing nothing for no change", () =>
      Effect.gen(function* () {
        const tickets = yield* Tickets.Tickets;
        const requesterId = yield* newPerson("Sam");
        const { id } = yield* tickets.open({ ...request, requesterId, channel: "web" });
        const agent = { type: "User", id: "bo" };
        yield* tickets.assign(id, agent, 1);
        expect((yield* tickets.assign(id, agent)).audit.version).toBe(2);
        expect(yield* Effect.flip(tickets.unassign(id, 1))).toMatchObject({
          _tag: "ConcurrencyConflict",
        });
        expect((yield* tickets.find({ assignee: agent })).items).toHaveLength(1);
        yield* tickets.unassign(id);
        expect((yield* tickets.find({ assignee: agent })).items).toEqual([]);

        const link = { article, relation: "viewed-before" } as const;
        yield* tickets.linkArticle(id, link);
        expect((yield* tickets.linkArticle(id, link)).articles).toHaveLength(1);
        const note = yield* tickets.addInternalNote(id, { body: "A known fault." });
        expect(
          yield* Effect.flip(tickets.linkArticle(id, { ...link, messageId: note.id })),
        ).toMatchObject({ code: "service.article-on-note" });
        const other = yield* tickets.open({ ...request, requesterId, channel: "web" });
        const elsewhere = Array.head((yield* tickets.messages(other.id)).items);
        const messageId = (yield* Effect.fromOption(elsewhere)).id;
        expect(yield* Effect.flip(tickets.linkArticle(id, { ...link, messageId }))).toEqual(
          new BizError.NotFound({ entity: "TicketMessage", id: messageId }),
        );
      }).pipe(withCompany, as("ana")));

    test("names the records it is about, of which a customer sees none until the host says so", () =>
      Effect.gen(function* () {
        const tickets = yield* Tickets.Tickets;
        const customers = yield* CustomerTickets.CustomerTickets;
        const requesterId = yield* newPerson("Sam", "sam");
        const { id } = yield* tickets.open({ ...request, requesterId, channel: "web" });
        const started = { record: { ...record, id: "so-2" }, startedFrom: record };
        yield* tickets.linkRecord(id, { record });
        const { records } = yield* tickets.linkRecord(id, started);
        expect(Option.getOrElse(records, Array.empty)).toMatchObject([
          { record, startedFrom: Option.none() },
          { record: started.record, startedFrom: Option.some(record) },
        ]);
        expect(yield* Effect.flip(tickets.unlinkRecord(id, started))).toMatchObject({
          code: "service.record-started",
        });
        expect((yield* customers.get(id).pipe(as("sam"))).records).toEqual([]);
        expect((yield* customers.find({}).pipe(as("sam"))).items).toMatchObject([{ records: [] }]);
      }).pipe(withCompany, as("ana")));

    test("updates its own fields, naming what changed and never what it says", () =>
      Effect.gen(function* () {
        const tickets = yield* Tickets.Tickets;
        const requesterId = yield* newPerson("Sam");
        const { id } = yield* tickets.open({
          ...request,
          requesterId,
          channel: "web",
          category: "login",
          extensions: { "acme.plan": "gold" },
        });
        const updated = yield* tickets.update(id, {
          subject: "Password reset fails",
          priority: "urgent",
          category: Option.none(),
        });
        expect([updated.subject, updated.priority, updated.category]).toEqual([
          "Password reset fails",
          "urgent",
          Option.none(),
        ]);
        expect(updated.extensions).toEqual({ "acme.plan": "gold" });
        expect((yield* tickets.update(id, { priority: "urgent" })).audit.version).toBe(2);
        expect((yield* tickets.update(id, { removeExtensions: ["acme.plan"] })).extensions).toEqual(
          {},
        );
        expect(
          (yield* Effect.flip(tickets.update(id, { extensions: { "other.app": 1 } }))).message,
        ).toMatch(/^extensions/);
        const [, ...events] = yield* takeEvents;
        expect(events.map(({ payload }) => payload)).toEqual([
          { ticketId: id, changed: ["subject", "category", "priority"], extensions: {} },
          { ticketId: id, changed: ["extensions"], extensions: {} },
        ]);
      }).pipe(withCompany, as("ana")));

    test("finds tickets by number, status, requester, organisation and subject", () =>
      Effect.gen(function* () {
        const tickets = yield* Tickets.Tickets;
        const sam = yield* newPerson("Sam");
        const kim = yield* newPerson("Kim");
        const acme = yield* newOrganisation("Acme Pty Ltd");
        const open = { ...request, channel: "web" };
        const first = yield* tickets.open({ ...open, requesterId: sam, organisationId: acme });
        const second = yield* tickets.open({ ...open, requesterId: kim, subject: "Refund" });
        yield* tickets.setStatus(second.id, "resolved");
        const found = (query: Parameters<typeof tickets.find>[0]) =>
          Effect.map(tickets.find(query), ({ items }) => items.map(({ number }) => number));
        expect(yield* found({ eq: { number: first.number } })).toEqual(["T-0001"]);
        expect(yield* found({ eq: { status: "resolved" } })).toEqual(["T-0002"]);
        expect(yield* found({ requester: kim })).toEqual(["T-0002"]);
        expect(yield* found({ organisation: acme })).toEqual(["T-0001"]);
        expect(yield* found({ search: "refund" })).toEqual(["T-0002"]);
      }).pipe(withCompany, as("ana")));

    test("opens nothing for a party the tenant lacks, a person as organisation, or bad input", () =>
      Effect.gen(function* () {
        const tickets = yield* Tickets.Tickets;
        const sam = yield* newPerson("Sam");
        const stranger = yield* newPerson("Kim").pipe(as("ana", otherTenant));
        const open = (input: Partial<Ticket.OpenInput>) =>
          Effect.flip(tickets.open({ ...request, requesterId: sam, channel: "web", ...input }));
        expect(yield* open({ requesterId: stranger })).toEqual(
          new BizError.NotFound({ entity: "Party", id: stranger }),
        );
        expect(yield* open({ organisationId: sam })).toMatchObject({
          code: "service.not-an-organisation",
        });
        expect((yield* open({ message: " " })).message).toMatch(/^message/);
        expect((yield* open({ extensions: { "other.app": 1 } })).message).toMatch(/^extensions/);
        // None of them took a number.
        const { number } = yield* tickets.open({ ...request, requesterId: sam, channel: "web" });
        expect(number).toBe("T-0001");
        expect(yield* takeEvents).toHaveLength(1);
      }).pipe(withCompany, as("ana")));
  });

  suite("a guest's request", (test) => {
    test("answers alike for a known and an unknown address, and names the form as the actor", () =>
      Effect.gen(function* () {
        const tickets = yield* Tickets.Tickets;
        yield* newPerson("Sam");
        const known = yield* tickets.openAsGuest(guest).pipe(asForm);
        const unknown = yield* tickets
          .openAsGuest({ ...guest, email: "nobody@example.com" })
          .pipe(asForm);
        const receipt = ({ ticketId }: Tickets.Receipt, number: string) =>
          new Tickets.Receipt({ ticketId, number: NumberSequence.DocumentNumber.make(number) });
        expect(known).toEqual(receipt(known, "T-0001"));
        expect(unknown).toEqual(receipt(unknown, "T-0002"));
        const stored = yield* tickets.get(known.ticketId);
        expect(stored.requester._tag).toBe("GuestRequester");
        expect(stored.audit.createdBy).toBe("contact-form");
        const [first, second] = yield* takeEvents;
        expect([first?.actor.kind, first?.actor.id]).toEqual(["system", "contact-form"]);
        // Nothing recorded tells them apart either.
        expect(Record.keys({ ...Object(first?.payload) })).toEqual(
          Record.keys({ ...Object(second?.payload) }),
        );
        expect(first?.payload).toMatchObject({ requesterId: null });
      }).pipe(withCompany, as("ana")));

    test("is only suggested to staff as a party's, and keeps its history once linked", () =>
      Effect.gen(function* () {
        const tickets = yield* Tickets.Tickets;
        const customers = yield* CustomerTickets.CustomerTickets;
        const sam = yield* newPerson("Sam", "sam");
        const kim = yield* newPerson("Kim", "kim");
        const { ticketId } = yield* tickets
          .openAsGuest({ ...guest, email: "SAM@example.com" })
          .pipe(asForm);
        expect(yield* tickets.suggestRequesters(ticketId)).toEqual([sam]);
        // The same address on Sam's own record gives no access.
        const hidden = new BizError.NotFound({ entity: "Ticket", id: ticketId });
        expect(yield* Effect.flip(customers.get(ticketId)).pipe(as("sam"))).toEqual(hidden);
        expect((yield* customers.find({}).pipe(as("sam"))).items).toEqual([]);

        yield* tickets.linkRequester(ticketId, kim);
        const linked = yield* tickets.linkRequester(ticketId, sam);
        expect(linked.requester).toMatchObject({
          partyId: sam,
          guest: Option.some({ email: "SAM@example.com" }),
        });
        expect(yield* tickets.suggestRequesters(ticketId)).toEqual([]);
        expect(yield* Effect.flip(customers.get(ticketId)).pipe(as("kim"))).toEqual(hidden);
        const { items } = yield* customers.messages(ticketId).pipe(as("sam"));
        expect(items.map(({ body }) => body)).toEqual([request.message]);

        const own = yield* tickets.open({ ...request, requesterId: sam, channel: "web" });
        expect(yield* Effect.flip(tickets.linkRequester(own.id, kim))).toMatchObject({
          code: "service.requester-fixed",
        });
      }).pipe(withCompany, as("ana")));

    test("joins the account of whoever the host confirms has the address, past one page", () =>
      Effect.gen(function* () {
        const tickets = yield* Tickets.Tickets;
        const sam = yield* newPerson("Sam", "sam");
        yield* Effect.forEach(Array.range(1, 51), () => tickets.openAsGuest(guest).pipe(asForm), {
          concurrency: 1,
          discard: true,
        });
        const other = yield* tickets
          .openAsGuest({ ...guest, email: "kim@example.com" })
          .pipe(asForm);
        expect(yield* tickets.linkVerifiedGuest("Sam@Example.com", sam)).toHaveLength(51);
        expect(yield* tickets.linkVerifiedGuest(guest.email, sam)).toEqual([]);
        expect((yield* tickets.get(other.ticketId)).requester._tag).toBe("GuestRequester");
      }).pipe(withCompany, as("ana")));
  });

  suite("a merged party's tickets", (test) => {
    test("move to the survivor, page after page, and are its customer's", () =>
      Effect.gen(function* () {
        const tickets = yield* Tickets.Tickets;
        const customers = yield* CustomerTickets.CustomerTickets;
        const parties = yield* Parties.Parties;
        const sam = yield* newPerson("Sam", "sam");
        const duplicate = yield* newPerson("Samuel", "samuel");
        const acme = yield* newOrganisation("Acme Pty Ltd");
        const acmeAgain = yield* newOrganisation("ACME");
        const open = { ...request, channel: "web" };
        yield* tickets.open({ ...open, requesterId: sam });
        yield* Effect.forEach(
          Array.range(1, 51),
          () => tickets.open({ ...open, requesterId: duplicate, organisationId: acmeAgain }),
          { concurrency: 1, discard: true },
        );
        const { ticketId } = yield* tickets.openAsGuest(guest).pipe(asForm);
        yield* tickets.linkRequester(ticketId, duplicate);

        yield* parties.merge(sam, [duplicate]);
        yield* parties.merge(acme, [acmeAgain]);
        yield* handleMerges();
        const total = (query: Parameters<typeof tickets.find>[0]) =>
          Effect.map(tickets.find(query, { limit: 100 }), ({ items }) => items.length);
        expect(yield* total({ requester: sam })).toBe(53);
        expect(yield* total({ requester: duplicate })).toBe(0);
        expect(yield* total({ organisation: acme })).toBe(51);
        // Both of the person's accounts see them all.
        const seen = yield* customers.find({}, { limit: 100 }).pipe(as("samuel"));
        expect(seen.items).toHaveLength(53);
        // The guest's address stays, so a wrong link can still be put right.
        expect((yield* tickets.get(ticketId)).requester).toMatchObject({
          guest: Option.some({ email: guest.email }),
        });
      }).pipe(withCompany, as("ana")));

    test("reach the last survivor when a later merge is handled first", () =>
      Effect.gen(function* () {
        const tickets = yield* Tickets.Tickets;
        const parties = yield* Parties.Parties;
        const first = yield* newPerson("Sam");
        const second = yield* newPerson("Samuel");
        const last = yield* newPerson("Samantha");
        const open = (requesterId: typeof first) =>
          tickets.open({ ...request, requesterId, channel: "web" });
        const { id } = yield* open(first);
        yield* parties.merge(second, [first]);
        yield* parties.merge(last, [second]);
        yield* handleMerges(Array.reverse);
        expect((yield* tickets.get(id)).requester).toMatchObject({ partyId: last });
        // One opened for, or linked to, a merged party names the survivor from the start.
        expect((yield* open(first)).requester).toMatchObject({ partyId: last });
        const { ticketId } = yield* tickets.openAsGuest(guest).pipe(asForm);
        expect((yield* tickets.linkRequester(ticketId, first)).requester).toMatchObject({
          partyId: last,
        });
      }).pipe(withCompany, as("ana")));
  });

  suite("what leaves a ticket", (test) => {
    test("records no text, name or address in an event", () =>
      Effect.gen(function* () {
        const tickets = yield* Tickets.Tickets;
        const parties = yield* Parties.Parties;
        const targets = yield* TicketTargets.TicketTargets;
        const target = { name: "Secret target", when: {}, resolution: 120, warnBefore: 30 };
        yield* configureTargets(target);
        const sam = yield* newPerson("Sam");
        const { ticketId: id } = yield* tickets.openAsGuest(guest).pipe(asForm);
        yield* tickets.reply(id, { body: "Secret answer", articles: [article] });
        yield* tickets.addInternalNote(id, { body: "Secret note" });
        yield* tickets.assign(id, { type: "User", id: "bo" });
        yield* tickets.setStatus(id, "open");
        const { id: queueId } = yield* (yield* Queues.Queues).create({ name: "Secret queue" });
        yield* tickets.moveToQueue(id, queueId);
        yield* tickets.linkArticle(id, { article, relation: "viewed-before" });
        yield* tickets.linkRecord(id, { record });
        yield* tickets.unlinkRecord(id, { record });
        yield* tickets.linkRequester(id, sam);
        yield* tickets.update(id, { subject: "Secret subject" });
        yield* parties.merge(yield* newPerson("Samantha"), [sam]);
        yield* handleMerges();
        yield* tickets.setStatus(id, "resolved");
        yield* tickets.rateAsRequester(id, { score: 2, comment: "Secret comment" });
        yield* tickets.setStatus(id, "closed");
        yield* tickets.setStatus(id, "open");
        yield* configureTargets({ ...target, resolution: 60 });
        yield* targets.applyToOpen;
        yield* TestClock.adjust("45 minutes");
        yield* targets.announceDue;
        yield* TestClock.adjust("1 hour");
        yield* targets.announceDue;
        const events = yield* takeEvents;
        // Every event the package has, so a new one cannot be missed.
        expect(Array.dedupe(events.map(({ type }) => type)).toSorted()).toEqual(
          TICKET_EVENTS.map(({ type }) => type).toSorted(),
        );
        const text = yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(events);
        expect(text).toContain("reset-password");
        expect(text).not.toMatch(/Secret|sign in|password is wrong|example\.com|Sam/);
      }).pipe(withCompany, as("ana")));

    test("asks for its action before every command and read, and changes nothing if denied", () =>
      Effect.gen(function* () {
        const tickets = yield* Tickets.Tickets;
        const sam = yield* newPerson("Sam", "sam");
        const { id } = yield* tickets.open({ ...request, requesterId: sam, channel: "web" });
        // Sam is a linked customer: the ready-made rules open none of these to them.
        const denied = {
          open: Effect.asVoid(tickets.open({ ...request, requesterId: sam, channel: "web" })),
          openAsGuest: Effect.asVoid(tickets.openAsGuest(guest)),
          update: Effect.asVoid(tickets.update(id, { priority: "high" })),
          get: Effect.asVoid(tickets.get(id)),
          find: Effect.asVoid(tickets.find({})),
          messages: Effect.asVoid(tickets.messages(id)),
          attachment: Effect.asVoid(tickets.attachment(id, Attachments.AttachmentId.make(sam))),
          reply: Effect.asVoid(tickets.reply(id, { body: "x" })),
          replyAsRequester: Effect.asVoid(tickets.replyAsRequester(id, { body: "x" })),
          rateAsRequester: Effect.asVoid(tickets.rateAsRequester(id, { score: 1 })),
          addInternalNote: Effect.asVoid(tickets.addInternalNote(id, { body: "x" })),
          assign: Effect.asVoid(tickets.assign(id, { type: "User", id: "sam" })),
          unassign: Effect.asVoid(tickets.unassign(id)),
          moveToQueue: Effect.asVoid(tickets.moveToQueue(id, Queue.QueueId.make(sam))),
          setStatus: Effect.asVoid(tickets.setStatus(id, "resolved")),
          linkArticle: Effect.asVoid(
            tickets.linkArticle(id, { article, relation: "viewed-before" }),
          ),
          linkRecord: Effect.asVoid(tickets.linkRecord(id, { record })),
          unlinkRecord: Effect.asVoid(tickets.unlinkRecord(id, { record })),
          suggestRequesters: Effect.asVoid(tickets.suggestRequesters(id)),
          linkRequester: Effect.asVoid(tickets.linkRequester(id, sam)),
          linkVerifiedGuest: Effect.asVoid(tickets.linkVerifiedGuest(guest.email, sam)),
        };
        // Every method of the service, so a new one cannot be missed.
        expect(Record.keys(denied).toSorted()).toEqual(Record.keys({ ...tickets }).toSorted());
        const errors = yield* Effect.forEach(
          Record.toEntries(denied),
          ([name, call]) => Effect.map(Effect.flip(call), ({ _tag }) => [name, _tag] as const),
          { concurrency: 1 },
        ).pipe(as("sam"));
        expect(errors).toEqual(Record.keys(denied).map((name) => [name, "Forbidden"]));
        expect((yield* tickets.get(id)).audit.version).toBe(1);
        expect(yield* takeEvents).toHaveLength(1);
      }).pipe(withCompany, as("ana")));
  });

  suite("a message's files", (test) => {
    test("are read by whoever reads the message, and by nobody else", () =>
      Effect.gen(function* () {
        const tickets = yield* Tickets.Tickets;
        const customers = yield* CustomerTickets.CustomerTickets;
        yield* newPerson("Sam", "sam");
        yield* newPerson("Kim", "kim");
        const opened = customers.open({ ...request, attachments: [screenshot, log] });
        const { id } = yield* opened.pipe(as("sam"));
        const other = yield* customers.open(request).pipe(as("kim"));
        const note = yield* tickets.addInternalNote(id, { body: "See this.", attachments: [log] });
        yield* tickets.reply(id, { body: "Like so?", attachments: [screenshot] });
        const all = yield* tickets.messages(id);
        expect(filesOn(all)).toEqual([
          ["screenshot.png", "sign-in.txt"],
          ["sign-in.txt"],
          ["screenshot.png"],
        ]);
        const shown = yield* customers.messages(id).pipe(as("sam"));
        expect(filesOn(shown)).toEqual([["screenshot.png", "sign-in.txt"], ["screenshot.png"]]);

        const [sent] = yield* Effect.fromNullishOr(all.items[0]?.attachments);
        const [secret] = note.attachments;
        const file = (yield* Effect.fromNullishOr(sent)).id;
        const hidden = (yield* Effect.fromNullishOr(secret)).id;
        const { attachment, content } = yield* tickets.attachment(id, file);
        expect([attachment, content]).toEqual([sent, screenshot.content]);
        expect((yield* customers.attachment(id, file).pipe(as("sam"))).content).toEqual(content);
        expect((yield* tickets.attachment(id, hidden)).content).toEqual(log.content);

        const missing = (entity: string, missingId: string) =>
          new BizError.NotFound({ entity, id: missingId });
        const refused = yield* Effect.all(
          [
            Effect.flip(customers.attachment(id, hidden)).pipe(as("sam")),
            Effect.flip(customers.attachment(id, file)).pipe(as("kim")),
            // Through a ticket Kim may see, which the file is not on.
            Effect.flip(customers.attachment(other.id, file)).pipe(as("kim")),
            Effect.flip(tickets.attachment(other.id, file)),
          ],
          { concurrency: 1 },
        );
        expect(refused).toEqual([
          missing("Attachment", hidden),
          missing("Ticket", id),
          missing("Attachment", file),
          missing("Attachment", file),
        ]);
      }).pipe(withCompany, as("ana")));

    test("are gone from the message once erased, and are never a file of another record", () =>
      Effect.gen(function* () {
        const tickets = yield* Tickets.Tickets;
        const attachments = yield* Attachments.Attachments;
        const requesterId = yield* newPerson("Sam");
        const { id } = yield* tickets.open({ ...request, requesterId, channel: "email" });
        const reply = tickets.replyAsRequester(id, {
          body: "Here.",
          attachments: [screenshot, log],
        });
        const [first] = (yield* reply).attachments;
        const file = (yield* Effect.fromNullishOr(first)).id;
        yield* attachments.erase(file);
        expect(filesOn(yield* tickets.messages(id))).toEqual([[], ["sign-in.txt"]]);
        const elsewhere = yield* attachments.add({
          entity: { entityKind: "Party", entityId: requesterId },
          ...screenshot,
        });
        const refused = yield* Effect.forEach(
          [file, elsewhere.id],
          (each) => Effect.flip(tickets.attachment(id, each)),
          { concurrency: 1 },
        );
        expect(refused.map(({ _tag }) => _tag)).toEqual(["NotFound", "NotFound"]);
      }).pipe(withCompany, as("ana")));

    test("are refused beyond what their sender may give, with the whole message", () =>
      Effect.gen(function* () {
        const tickets = yield* Tickets.Tickets;
        const requesterId = yield* newPerson("Sam");
        const large = { ...screenshot, content: new Uint8Array(5 * 1024 * 1024 + 1) };
        const pathsOf = (attachments: ReadonlyArray<typeof screenshot>) =>
          Effect.map(
            Effect.flip(tickets.openAsGuest({ ...guest, attachments }).pipe(asForm)),
            (error) => (isInvalid(error) ? error.issues.map(({ path }) => path) : [error._tag]),
          );
        expect(yield* pathsOf(Array.replicate(screenshot, 4))).toEqual([["attachments"]]);
        expect(yield* pathsOf([large])).toEqual([["attachments"]]);
        expect(yield* pathsOf([{ ...screenshot, contentType: "IMAGE/PNG; q=1" }, log])).toEqual([
          ["attachments", 1, "contentType"],
        ]);
        // Staff may send what a guest may not, and nothing was opened before.
        const { id, number } = yield* tickets.open({
          ...request,
          requesterId,
          channel: "email",
          attachments: [log, large],
        });
        expect(number).toBe("T-0001");

        yield* tickets.setStatus(id, "resolved");
        yield* tickets.setStatus(id, "closed");
        const late = tickets.reply(id, { body: "One more.", attachments: [log] });
        expect((yield* Effect.flip(late))._tag).toBe("InvalidTransition");
        expect(filesOn(yield* tickets.messages(id))).toEqual([["sign-in.txt", "screenshot.png"]]);
      }).pipe(withCompany, as("ana")));
  });

  suite("CustomerTickets", (test) => {
    test("shows a ticket to its requester and their organisation's manager, and to nobody else", () =>
      Effect.gen(function* () {
        const tickets = yield* Tickets.Tickets;
        const customers = yield* CustomerTickets.CustomerTickets;
        const parties = yield* Parties.Parties;
        const acme = yield* newOrganisation("Acme Pty Ltd");
        const sam = yield* newPerson("Sam", "requester");
        const relate = (id: typeof sam, role?: string) =>
          parties.relate(id, { kind: "contact-of", partyId: acme, ...(role && { role }) });
        yield* relate(sam);
        yield* relate(yield* newPerson("Kim", "colleague"), "buyer");
        yield* relate(yield* newPerson("Max", "manager"), "manager");
        yield* newPerson("Lou", "other-customer");
        const { id } = yield* tickets.open({
          ...request,
          requesterId: sam,
          organisationId: acme,
          channel: "web",
        });
        const unrelated = yield* tickets.openAsGuest(guest).pipe(asForm);

        /** What a viewer gets from each call: the outcome's tag, or how much they see. */
        const seen = (user: string) =>
          Effect.gen(function* () {
            const tag = <A, E extends { readonly _tag: string }, R>(call: Effect.Effect<A, E, R>) =>
              Effect.match(call, { onFailure: ({ _tag }) => _tag, onSuccess: () => "ok" });
            return {
              get: yield* tag(customers.get(id)),
              messages: yield* tag(customers.messages(id)),
              find: (yield* customers.find({})).items.map((ticket) => ticket.id),
              reply: yield* tag(customers.reply(id, { body: "Any news?" })),
              guest: yield* tag(customers.get(unrelated.ticketId)),
              staffGet: yield* tag(tickets.get(id)),
              staffFind: yield* tag(tickets.find({})),
              staffReply: yield* tag(tickets.reply(id, { body: "x" })),
            };
          }).pipe(as(user));
        const staffDenied = {
          staffGet: "Forbidden",
          staffFind: "Forbidden",
          staffReply: "Forbidden",
        };
        const nothing = {
          get: "NotFound",
          messages: "NotFound",
          find: [],
          reply: "NotFound",
          guest: "NotFound",
          ...staffDenied,
        };
        expect(yield* seen("requester")).toEqual({
          ...nothing,
          get: "ok",
          messages: "ok",
          find: [id],
          reply: "ok",
        });
        expect(yield* seen("manager")).toEqual({
          ...nothing,
          get: "ok",
          messages: "ok",
          find: [id],
          reply: "Forbidden",
        });
        expect(yield* seen("colleague")).toEqual(nothing);
        expect(yield* seen("other-customer")).toEqual(nothing);
        expect(yield* seen("no-party")).toEqual(nothing);
        expect(yield* seen("ana")).toEqual({
          ...nothing,
          staffGet: "ok",
          staffFind: "ok",
          staffReply: "ok",
        });
      }).pipe(withCompany, as("ana")));

    test("ends access as soon as the account or the relationship is gone", () =>
      Effect.gen(function* () {
        const customers = yield* CustomerTickets.CustomerTickets;
        const parties = yield* Parties.Parties;
        const acme = yield* newOrganisation("Acme Pty Ltd");
        const sam = yield* newPerson("Sam", "sam");
        const max = yield* newPerson("Max", "max");
        yield* parties.relate(sam, { kind: "contact-of", partyId: acme });
        yield* parties.relate(max, { kind: "contact-of", partyId: acme, role: "manager" });
        const { id } = yield* customers.open({ ...request, organisationId: acme }).pipe(as("sam"));
        const canSee = (user: string) =>
          Effect.gen(function* () {
            const got = yield* Effect.isSuccess(customers.get(id));

            return [got, (yield* customers.find({})).items.length];
          }).pipe(as(user));
        expect([yield* canSee("sam"), yield* canSee("max")]).toEqual([
          [true, 1],
          [true, 1],
        ]);
        yield* parties.unrelate(max, "contact-of", acme);
        yield* parties.unlinkAccount(sam, { type: "User", id: "sam" });
        expect([yield* canSee("sam"), yield* canSee("max")]).toEqual([
          [false, 0],
          [false, 0],
        ]);
      }).pipe(withCompany, as("ana")));

    test("pages a list without counting what is hidden, latest answer first", () =>
      Effect.gen(function* () {
        const tickets = yield* Tickets.Tickets;
        const customers = yield* CustomerTickets.CustomerTickets;
        const requesterId = yield* newPerson("Sam", "sam");
        const mine = yield* Effect.forEach(
          ["One", "Two", "Three"],
          (subject) =>
            Effect.gen(function* () {
              yield* TestClock.adjust("1 minute");
              yield* tickets.openAsGuest(guest).pipe(asForm);
              return yield* tickets.open({ ...request, subject, requesterId, channel: "web" });
            }),
          { concurrency: 1 },
        );
        const first = yield* Effect.fromNullishOr(mine[0]);
        yield* TestClock.adjust("1 minute");
        yield* tickets.reply(first.id, { body: "Looking into it." });
        const page = (query: CustomerTickets.CustomerQuery, cursor?: Page.Cursor) =>
          customers.find(query, { limit: 2, ...(cursor && { cursor }) }).pipe(as("sam"));
        const subjects = ({
          items,
        }: {
          readonly items: ReadonlyArray<{ readonly subject: string }>;
        }) => items.map(({ subject }) => subject);
        const start = yield* page({});
        expect(subjects(start)).toEqual(["One", "Three"]);
        const rest = yield* page({}, yield* Effect.fromOption(start.nextCursor));
        expect(subjects(rest)).toEqual(["Two"]);
        expect(rest.nextCursor).toEqual(Option.none());
        expect(subjects(yield* page({ latest: "opened" }))).toEqual(["Three", "Two"]);
        expect(subjects(yield* page({ status: ["waiting-on-customer"] }))).toEqual(["One"]);
      }).pipe(withCompany, as("ana")));

    test("puts a party's tickets on its timeline among its activities, and no note", () =>
      Effect.gen(function* () {
        const tickets = yield* Tickets.Tickets;
        const parties = yield* Parties.Parties;
        const activities = yield* Activities.Activities;
        const sam = yield* newPerson("Sam");
        const twin = yield* newPerson("Samuel");
        const acme = yield* newOrganisation("Acme Pty Ltd");
        const open = (subject: string, requesterId = sam) =>
          tickets.open({
            ...request,
            subject,
            requesterId,
            organisationId: acme,
            channel: "web",
          });
        const later = TestClock.adjust("1 hour");
        const call = (subject: string) =>
          Effect.flatMap(DateTime.now, (occurredAt) =>
            activities.log({ type: "call", subject, occurredAt, partyIds: [sam, acme] }),
          );

        const long = yield* open("Long", twin);
        yield* later;
        yield* call("First call");
        const short = yield* open("Short");
        yield* later;
        yield* tickets.setStatus(short.id, "resolved");
        yield* later;
        yield* tickets.addInternalNote(short.id, { body: "A secret." });
        yield* tickets.setStatus(short.id, "closed");
        yield* tickets.setStatus(long.id, "waiting-on-customer");
        yield* later;
        yield* call("Second call");
        yield* later;
        yield* tickets.setStatus(long.id, "resolved");
        yield* later;
        yield* tickets.replyAsRequester(long.id, { body: "Still broken." });
        yield* parties.merge(sam, [twin]);

        const timeline = yield* Timeline.Timeline;
        const all = [
          "Ticket T-0001 reopened",
          "Ticket T-0001 resolved",
          "Second call",
          "Ticket T-0002 closed",
          "Ticket T-0002 resolved",
          "First call",
          "Ticket T-0002 opened",
          "Ticket T-0001 opened",
        ];
        const pagesOf = (
          id: Party.PartyId,
          page: Page.Request,
        ): Effect.Effect<
          ReadonlyArray<Timeline.Entry>,
          Effect.Error<ReturnType<Timeline.Service["forParty"]>>,
          Parties.CallContext
        > =>
          Effect.flatMap(timeline.forParty(id, {}, page), ({ items, nextCursor }) =>
            Option.match(nextCursor, {
              onNone: () => Effect.succeed(items),
              onSome: (cursor) =>
                Effect.map(pagesOf(id, { ...page, cursor }), Array.prependAll(items)),
            }),
          );
        const read = yield* Effect.forEach(
          Array.cartesian([sam, acme], [1, 2, 3, 50]),
          ([id, limit]) => pagesOf(id, { limit }),
          { concurrency: 1 },
        );
        expect(
          Array.map(
            read,
            Array.map(({ title }) => title),
          ),
        ).toEqual(Array.map(read, () => all));
        expect(read[0]?.[0]).toMatchObject({
          type: "service.ticket-reopened",
          source: "service",
          detail: Option.some("Long"),
          record: Option.some({ type: "Ticket", id: long.id }),
        });
        const text = yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(read);
        expect(text).not.toMatch(/secret/);
        const closed = yield* timeline.forParty(sam, { types: ["service.ticket-closed"] });
        expect(closed.items.map(({ title }) => title)).toEqual(["Ticket T-0002 closed"]);
      }).pipe(withCompany, as("ana")));

    test("never returns an internal note, or who among staff answered", () =>
      Effect.gen(function* () {
        const tickets = yield* Tickets.Tickets;
        const customers = yield* CustomerTickets.CustomerTickets;
        yield* newPerson("Sam", "sam");
        const { id } = yield* customers.open(request).pipe(as("sam"));
        yield* tickets.addInternalNote(id, { body: "Do not tell them." });
        yield* tickets.reply(id, { body: "We are on it." });
        yield* tickets.assign(id, { type: "User", id: "ana" });
        const all = yield* Effect.all(
          [customers.get(id), customers.find({}), customers.messages(id)],
          { concurrency: 1 },
        ).pipe(as("sam"));
        expect(all[2].items.map(({ by, body }) => [by, body])).toEqual([
          ["customer", request.message],
          ["staff", "We are on it."],
        ]);
        const text = yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(all);
        expect(text).not.toMatch(/Do not tell|ana/);
        expect((yield* tickets.messages(id)).items).toHaveLength(3);
      }).pipe(withCompany, as("ana")));

    test("opens only as the linked person, and only for an organisation of theirs", () =>
      Effect.gen(function* () {
        const customers = yield* CustomerTickets.CustomerTickets;
        const acme = yield* newOrganisation("Acme Pty Ltd");
        const sam = yield* newPerson("Sam", "sam");
        const opened = yield* customers.open(request).pipe(as("sam"));
        expect(opened.requesterId).toEqual(Option.some(sam));
        expect(
          yield* Effect.flip(customers.open({ ...request, organisationId: acme })).pipe(as("sam")),
        ).toMatchObject({ code: "service.not-a-contact" });
        const strangers = [Auth.Entity.ref("User", "nobody"), Auth.System.ref("contact-form")];
        const refused = yield* Effect.forEach(
          strangers,
          (principal) => Effect.flip(customers.open(request)).pipe(asPrincipal(principal)),
          { concurrency: 1 },
        );
        expect(refused.map(({ _tag }) => _tag)).toEqual(["Forbidden", "Forbidden"]);
      }).pipe(withCompany, as("ana")));
  });
};
