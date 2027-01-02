/** What the activity and timeline services do, whatever stores the activities. */
import { eventsOf } from "../../../core/tests/trail.fixtures.ts";
import { expect } from "vite-plus/test";
import * as Audit from "@thomasfosterau/effect-biz/Audit";
import * as Id from "@thomasfosterau/effect-biz/Id";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Struct from "effect/Struct";
import * as TestClock from "effect/testing/TestClock";
import * as Activities from "@thomasfosterau/effect-biz/crm/Activities";
import * as Activity from "@thomasfosterau/effect-biz/crm/Activity";
import * as ActivityEvent from "@thomasfosterau/effect-biz/crm/ActivityEvent";
import * as ActivitySubscriber from "../../src/crm/ActivitySubscriber.ts";
import * as Leads from "@thomasfosterau/effect-biz/crm/Leads";
import * as Timeline from "@thomasfosterau/effect-biz/crm/Timeline";
import {
  as,
  handleAll,
  hour,
  organisation,
  otherTenant,
  refusalsOf,
  takeEvents,
} from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";
import { CrmStores } from "../../src/crm/internal/stores.ts";
import { isActivityOf } from "./matching.ts";

const events = Effect.map(takeEvents(eventsOf(ActivityEvent)), (found) =>
  Array.map(found, ({ type }) => type.replace("crm.activity.", "")),
);

const newParty = Effect.fnUntraced(function* (name: string) {
  const parties = yield* Parties.Parties;

  return (yield* parties.create({ details: organisation(name) })).id;
});

const lee: Party.Account = { type: "User", id: "lee" };

/** The titles on every page of a party's timeline from this request on. */
const pagesOf = (
  id: Party.PartyId,
  request: Page.Request,
): Effect.Effect<
  ReadonlyArray<ReadonlyArray<string>>,
  Effect.Error<ReturnType<Timeline.Service["forParty"]>>,
  Timeline.Timeline | Parties.CallContext
> =>
  Effect.gen(function* () {
    const timeline = yield* Timeline.Timeline;
    const page = yield* timeline.forParty(id, {}, request);
    const rest = yield* Effect.forEach(
      Option.toArray(page.nextCursor),
      (cursor) => pagesOf(id, { ...request, cursor }),
      { concurrency: 1 },
    );

    return [Array.map(page.items, ({ title }) => title), ...Array.flatten(rest)];
  });

/** An activity at version 1, as one of the variants a query tells apart. */
const newActivity = Effect.fnUntraced(function* (variant: Partial<Activity.Activity> = {}) {
  const audit = yield* Audit.created;

  return new Activity.Activity({
    id: yield* Id.generate(Activity.ActivityId),
    type: "task",
    subject: "Send the brochure",
    body: Option.none(),
    status: "planned",
    dueAt: Option.none(),
    remindAt: Option.none(),
    occurredAt: Option.none(),
    at: audit.createdAt,
    assignee: Option.none(),
    partyIds: [],
    attendees: [],
    relatedTo: [],
    extensions: {},
    audit,
    ...variant,
  });
});

const acme = Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0000000000d1");
const beta = Party.PartyId.make("0190a6e4-1c2d-7abc-8def-0000000000d2");

export const activitiesSuite = <E>(storage: Storage<E>): void =>
  suite("activities", storage, (test) => {
    Array.forEach(
      Testing.repositoryContract({
        repository: CrmStores.from("activities"),
        make: newActivity(),
        change: (activity) =>
          new Activity.Activity({ ...Struct.omit(activity, ["subject"]), subject: "Changed" }),
      }),
      (contractCase) => test(contractCase.name, () => contractCase.run),
    );

    test("finds exactly the activities that match", () =>
      Effect.gen(function* () {
        const repository = yield* CrmStores.from("activities");
        const ticket = { type: "Ticket", id: "t1" };
        const all = yield* Effect.forEach(
          [
            {},
            { partyIds: [acme] },
            { partyIds: [beta, acme] },
            { assignee: Option.some(lee) },
            { assignee: Option.some({ type: "System", id: "lee" }) },
            { relatedTo: [ticket] },
            { relatedTo: [{ ...ticket, system: "zendesk" }] },
            { dueAt: Option.some(hour(1)) },
            { dueAt: Option.some(hour(2)), remindAt: Option.some(hour(1)) },
          ],
          newActivity,
          { concurrency: 1 },
        );
        yield* Effect.forEach(all, repository.insert, { concurrency: 1, discard: true });
        const cases: ReadonlyArray<Activity.ActivityQuery> = [
          { partyIds: [acme] },
          { partyIds: [beta] },
          { partyIds: [beta, acme] },
          { partyIds: [] },
          { assignee: lee },
          { relatedTo: ticket },
          { relatedTo: { ...ticket, system: "zendesk" } },
          { dueBefore: hour(2) },
          { dueBefore: hour(3) },
          { remindBy: hour(1) },
          { remindBy: hour(0) },
        ];
        const found = yield* Effect.forEach(
          cases,
          (query) =>
            Effect.map(repository.find(query), ({ items }) => ({
              query,
              ids: Array.map(items, ({ id }) => id),
            })),
          { concurrency: 1 },
        );
        expect(found).toEqual(
          Array.map(cases, (query) => ({
            query,
            ids: Array.map(
              Array.filter(all, (each) => isActivityOf(each, query)),
              ({ id }) => id,
            ),
          })),
        );
        expect(Array.map(found, ({ ids }) => ids.length)).toEqual([
          2, 1, 2, 0, 1, 1, 1, 1, 2, 1, 0,
        ]);
      }).pipe(as("ana")));

    test("takes a task from planned to done, and back", () =>
      Effect.gen(function* () {
        const activities = yield* Activities.Activities;
        const id = yield* newParty("Acme");
        const task = yield* activities.plan({
          type: "task",
          subject: "Send the brochure",
          dueAt: hour(5),
          remindAt: hour(4),
          assignee: lee,
          partyIds: [id, id],
        });
        expect(task).toMatchObject({ status: "planned", at: hour(5), partyIds: [id] });
        const done = yield* activities.complete(task.id, { occurredAt: hour(3), body: "Sent." });
        expect(done).toMatchObject({
          status: "done",
          at: hour(3),
          remindAt: Option.none(),
          body: Option.some("Sent."),
        });
        expect((yield* Effect.flip(activities.complete(task.id)))._tag).toBe("InvalidTransition");
        const again = yield* activities.reopen(task.id);
        expect(again).toMatchObject({ status: "planned", at: hour(5) });
        yield* activities.cancel(task.id);
        expect((yield* Effect.flip(activities.cancel(task.id)))._tag).toBe("InvalidTransition");
        yield* activities.reopen(task.id);
        expect((yield* Effect.flip(activities.reopen(task.id)))._tag).toBe("InvalidTransition");
        expect(yield* events).toEqual([
          "planned",
          "completed",
          "reopened",
          "cancelled",
          "reopened",
        ]);
      }).pipe(as("ana")));

    test("edits what it may, and refuses a time its status has none of", () =>
      Effect.gen(function* () {
        const activities = yield* Activities.Activities;
        const task = yield* activities.plan({ type: "task", subject: "Call", dueAt: hour(5) });
        const call = yield* activities.log({ type: "call", subject: "Called" });
        const undated = yield* activities.update(task.id, {
          subject: "Call back",
          dueAt: Option.none(),
          relatedTo: [{ type: "Order", id: "o1" }],
        });
        expect(undated.at).toEqual(undated.audit.createdAt);
        expect((yield* activities.update(call.id, { occurredAt: hour(2) })).at).toEqual(hour(2));
        yield* activities.update(call.id, { subject: "Called" });
        expect(yield* events).toEqual(["planned", "logged", "updated", "updated"]);

        const refused = yield* Effect.forEach(
          [
            activities.update(task.id, { occurredAt: hour(1) }),
            activities.update(call.id, { dueAt: Option.some(hour(1)) }),
            activities.update(call.id, { remindAt: Option.some(hour(1)) }),
          ],
          (update) => Effect.flip(update),
          { concurrency: 1 },
        );
        expect(refused).toMatchObject([
          { code: "crm.activity-not-done" },
          { code: "crm.activity-not-planned" },
          { code: "crm.activity-not-planned" },
        ]);
      }).pipe(as("ana")));

    test("raises each reminder once, when it is due and still wanted", () =>
      Effect.gen(function* () {
        const activities = yield* Activities.Activities;
        const start = yield* DateTime.now;
        const after = (hours: number) => DateTime.add(start, { hours });
        const plan = (subject: string, remindAt: DateTime.Utc) =>
          activities.plan({ type: "task", subject, remindAt, dueAt: after(9), assignee: lee });
        const due = yield* plan("Due", after(1));
        yield* plan("Later", after(3));
        const cancelled = yield* plan("Cancelled", after(1));
        yield* activities.cancel(cancelled.id);

        expect(yield* activities.raiseReminders).toBe(0);
        yield* TestClock.adjust("2 hours");
        expect(yield* activities.raiseReminders).toBe(1);
        expect(yield* activities.raiseReminders).toBe(0);
        expect(
          Array.map(yield* takeEvents([ActivityEvent.ReminderDue]), ({ payload }) => payload),
        ).toMatchObject([{ activityId: due.id, assignee: lee }]);
        yield* TestClock.adjust("2 hours");
        expect(yield* activities.raiseReminders).toBe(1);
      }).pipe(as("ana")));

    test("merges what every module knows of a party, the latest first, a page at a time", () =>
      Effect.gen(function* () {
        const activities = yield* Activities.Activities;
        const id = yield* newParty("Acme");
        const log = (subject: string, hours: number, partyIds: ReadonlyArray<Party.PartyId>) =>
          activities.log({ type: "call", subject, occurredAt: hour(hours), partyIds });
        yield* log("c1", 3, [id]);
        yield* log("c2", 3, [id]);
        yield* log("c3", 4, [id]);
        yield* log("Somebody else's", 4, []);
        yield* activities.plan({ type: "task", subject: "Not done", partyIds: [id] });
        const mistake = yield* log("Mistake", 4, [id]);
        yield* activities.archive(mistake.id);

        // At hour 3: billing, then crm, then sales, each by id.
        const all = ["i2", "c3", "i1", "p1", "c1", "c2", "o1", "o2", "q1"];
        yield* Effect.forEach(
          Array.range(1, all.length + 1),
          (limit) =>
            Effect.map(pagesOf(id, { limit }), (pages) => {
              expect(pages).toEqual(Array.chunksOf(all, limit));
            }),
          { concurrency: 1 },
        );
      }).pipe(as("ana")));

    test("starts a page where the last one ended, whatever has happened since", () =>
      Effect.gen(function* () {
        const activities = yield* Activities.Activities;
        const timeline = yield* Timeline.Timeline;
        const id = yield* newParty("Acme");
        const first = yield* timeline.forParty(id, {}, { limit: 2 });
        yield* activities.log({
          type: "note",
          subject: "New",
          occurredAt: hour(8),
          partyIds: [id],
        });
        const second = yield* timeline.forParty(
          id,
          {},
          { limit: 2, cursor: yield* Effect.fromOption(first.nextCursor) },
        );
        expect(
          Array.map([...first.items, ...second.items], (entry) => [entry.source, entry.title]),
        ).toEqual([
          ["billing", "i2"],
          ["billing", "i1"],
          ["billing", "p1"],
          ["sales", "o1"],
        ]);
        const { nextCursor } = yield* activities.find({}, { limit: 1 });
        expect(Option.isNone(nextCursor)).toBe(true);
      }).pipe(as("ana")));

    test("shows only the types asked for", () =>
      Effect.gen(function* () {
        const activities = yield* Activities.Activities;
        const timeline = yield* Timeline.Timeline;
        const id = yield* newParty("Acme");
        const log = (type: string) =>
          activities.log({ type, subject: type, occurredAt: hour(2), partyIds: [id] });
        yield* log("call");
        yield* log("note");
        const titles = Effect.fn("titles")(function* (types: ReadonlyArray<string>) {
          const { items } = yield* timeline.forParty(id, { types });

          return Array.map(items, ({ title }) => title);
        });
        expect(yield* titles(["crm.call", "sales.order-confirmed"])).toEqual(["o1", "o2", "call"]);
        expect(yield* titles(["billing.paid"])).toEqual(["p1"]);
        expect(yield* titles([])).toEqual([]);
      }).pipe(as("ana")));

    test("follows a party that was merged, before and after its activities move", () =>
      Effect.gen(function* () {
        const activities = yield* Activities.Activities;
        const parties = yield* Parties.Parties;
        const timeline = yield* Timeline.Timeline;
        const [survivor, merged, earlier] = [
          yield* newParty("Acme"),
          yield* newParty("Acme again"),
          yield* newParty("Acme at first"),
        ];
        const call = yield* activities.log({
          type: "call",
          subject: "Called",
          partyIds: [earlier, survivor],
        });
        yield* parties.merge(merged, [earlier]);
        yield* parties.merge(survivor, [merged]);
        const calls = Effect.map(timeline.forParty(earlier, { types: ["crm.call"] }), ({ items }) =>
          Array.map(items, ({ title }) => title),
        );
        expect(yield* calls).toEqual(["Called"]);
        yield* handleAll(yield* ActivitySubscriber.repointMerged);
        expect(yield* calls).toEqual(["Called"]);
        expect((yield* activities.get(call.id)).partyIds).toEqual([survivor]);
      }).pipe(as("ana")));

    test("puts what was done with a lead on the timeline of who it became", () =>
      Effect.gen(function* () {
        const activities = yield* Activities.Activities;
        const leads = yield* Leads.Leads;
        const timeline = yield* Timeline.Timeline;
        const lead = yield* leads.create({
          person: { givenName: "Sam" },
          organisationName: "Acme",
          source: "referral",
        });
        yield* activities.log({
          type: "call",
          subject: "First call",
          relatedTo: [{ type: "Lead", id: lead.id }],
        });
        const { conversion } = yield* leads.convert(lead.id);
        yield* handleAll(yield* ActivitySubscriber.followConverted);
        const { partyId, contactId } = yield* Effect.fromOption(conversion);
        const titles = yield* Effect.forEach(
          [partyId, yield* Effect.fromOption(contactId)],
          (id) =>
            Effect.map(timeline.forParty(id, { types: ["crm.call"] }), ({ items }) =>
              Array.map(items, ({ title }) => title),
            ),
          { concurrency: 1 },
        );
        expect(titles).toEqual([["First call"], ["First call"]]);
      }).pipe(as("ana")));

    test("refuses who may not, a party not known, and a cursor of another query", () =>
      Effect.gen(function* () {
        const activities = yield* Activities.Activities;
        const parties = yield* Parties.Parties;
        const timeline = yield* Timeline.Timeline;
        const id = yield* newParty("Acme").pipe(as("ana"));
        yield* newParty("Beta").pipe(as("ana"));
        const { nextCursor } = yield* parties.find({}, { limit: 1 }).pipe(as("ana"));
        const cursor = yield* Effect.fromOption(nextCursor);
        const note = yield* activities.log({ type: "note", subject: "Note" }).pipe(as("ana"));
        const refusals = yield* refusalsOf([
          activities.log({ type: "note", subject: "Note" }).pipe(as("lee")),
          activities.plan({ type: "task", subject: "Task" }).pipe(as("lee")),
          activities.get(note.id).pipe(as("lee")),
          activities.find({}).pipe(as("lee")),
          activities.update(note.id, {}).pipe(as("lee")),
          activities.cancel(note.id).pipe(as("lee")),
          activities.archive(note.id).pipe(as("lee")),
          activities.restore(note.id).pipe(as("lee")),
          activities.raiseReminders.pipe(as("lee")),
          timeline.forParty(id).pipe(as("lee")),
          timeline.forParty(id).pipe(as("ana", otherTenant)),
          activities.log({ type: "note", subject: "Note", partyIds: [acme] }).pipe(as("ana")),
          activities.log({ type: "A Note", subject: "Note" }).pipe(as("ana")),
          timeline.forParty(id, {}, { cursor }).pipe(as("ana")),
        ]);
        expect(refusals).toEqual([
          ...Array.replicate("Forbidden", 10),
          "NotFound",
          "NotFound",
          "ValidationError",
          "ValidationError",
        ]);
      }));
  });
