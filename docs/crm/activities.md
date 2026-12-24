# Activities and the timeline

An activity is something staff did with a [party](../party/parties.md), or are to do: a call, a meeting, a note, a task. The timeline puts the ones that are done together with what every other module knows, so that anybody can read the whole history of a relationship in one place.

## Activities (`./Activity`, `./Activities`)

An activity has a `type` (`task`, `call`, `meeting`, `email`, `note`, or the host's own in kebab case), a subject, a body, and:

- **The parties it is with**, the staff accounts that attended, and the records it is about. A record is a type and an id, with a `system` when an outside one holds it: `{ type: "Ticket", id: "42", system: "zendesk" }`.
- **A status**: `planned`, `done` or `cancelled`.
- **When**: a planned one may be due, and one that is done has a time it happened. `at` is whichever of the two there is, or else when it was entered, and is what to sort by.
- The host's own [extension fields](../core/extensions.md).

| Call | What it does |
| --- | --- |
| `log` | Records something that happened. |
| `plan` | Records something to do, with an assignee, a due time and a reminder. |
| `complete`, `cancel`, `reopen` | Move it on. `complete` can say what came of it. |
| `update` | Changes its other fields. |
| `find` | Lists them: `{ assignee, eq: { status: "planned" }, dueBefore: now }` is what somebody is late with. |
| `raiseReminders` | Records `crm.activity.reminder-due` for each reminder whose time has come, once each. |

Nothing here sends a notification. The host calls `raiseReminders` on a schedule, for each tenant, as a principal allowed `activity:remind`, and its own [subscriber](../core/events.md) to the event sends the email or the push message.

An email is logged by whoever has it: this module reads no mailbox.

## The timeline (`./Timeline`)

`forParty` returns what happened with a party, the latest first. It reads:

- the activities with the party that are done, as entries of type `crm.<type>`: `crm.call`;
- every `TimelineSource` the host gives its layer, such as the service module's [`TicketTimeline.source`](../service/tickets.md#on-a-partys-timeline-tickettimeline).

```ts
import { DateTime, Effect, Layer, Option } from "effect";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PartyRepository from "@thomasfosterau/effect-biz/party/PartyRepository";
import * as ProfileRepository from "@thomasfosterau/effect-biz/party/ProfileRepository";
import * as TimelineSource from "@thomasfosterau/effect-biz/party/TimelineSource";
import * as Activities from "@thomasfosterau/effect-biz/crm/Activities";
import * as ActivityRepository from "@thomasfosterau/effect-biz/crm/ActivityRepository";
import * as Timeline from "@thomasfosterau/effect-biz/crm/Timeline";

const at = DateTime.makeUnsafe;

// What a sales module would export, here with one order in it.
const sales = TimelineSource.fromEntries("sales", () =>
  Effect.succeed([
    new TimelineSource.TimelineEntry({
      id: "SO-1042",
      type: "sales.order-confirmed",
      at: at("2026-03-03T01:00:00Z"),
      title: "Order SO-1042 confirmed",
      detail: Option.none(),
      record: Option.some({ type: "Order", id: "SO-1042" }),
    }),
  ]),
);

const program = Effect.gen(function* () {
  const parties = yield* Parties.Parties;
  const activities = yield* Activities.Activities;
  const timeline = yield* Timeline.Timeline;

  const details = new Party.Organisation({ legalName: "Acme Pty Ltd", tradingNames: [] });
  const acme = yield* parties.create({ details, roles: ["customer"] });
  yield* activities.log({
    type: "call",
    subject: "Asked for a quote",
    occurredAt: at("2026-03-01T01:00:00Z"),
    partyIds: [acme.id],
  });
  const task = yield* activities.plan({
    type: "task",
    subject: "Send the quote",
    dueAt: at("2026-03-04T01:00:00Z"),
    partyIds: [acme.id],
  });
  yield* activities.complete(task.id, { occurredAt: at("2026-03-02T01:00:00Z") });

  const { items } = yield* timeline.forParty(acme.id);
  return items.map(({ type, title }) => `${type}: ${title}`);
});

const layer = Layer.mergeAll(
  Timeline.layer(Effect.succeed([sales])),
  Activities.layer,
  Parties.layer,
).pipe(
  Layer.provide([
    ActivityRepository.layerMemory,
    PartyRepository.layerMemory,
    ProfileRepository.layerMemory,
    UnitOfWork.layerMemory,
    EventRecorder.layer.pipe(Layer.provide(Outbox.layerMemory)),
    Localisation.layerDefault,
    Extension.layerEmpty,
    Authorization.layerPermissive, // allows everything: give your own policies instead
  ]),
  Layer.provide(Id.layer),
);

Effect.runPromise(
  program.pipe(
    Effect.provide(layer),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Authorization.withActor(),
    Auth.System.provide("example"),
  ),
).then(console.log);
// [
//   "sales.order-confirmed: Order SO-1042 confirmed",
//   "crm.task: Send the quote",
//   "crm.call: Asked for a quote",
// ]
```

A page holds at most 100 entries, and `{ types: ["crm.call"] }` narrows it. Paging is stable: something that happens while somebody reads does not shift the later pages, and entries at the same time have a fixed order.

### Contributing a source

`TimelineSource` is in the party module, so a module contributes without knowing of this one. It is a name and a `read`, over the module's own store, that:

- returns entries of any of `partyIds`: the party asked for, and those merged into it, so a record that kept an old id is found;
- applies `types`, `at` and `afterId` when they are given;
- sorts by time, the latest first, and by ascending `id` where times are equal;
- returns no more than `limit`, and leaves none out below it.

`TimelineSource.fromEntries` does all of that over a list. A source checks no policy: `timeline:read` on the party shows every source's entries, so leave out what not all of them may see.

## What the host runs

- `ActivitySubscriber.repointMerged` names the survivor in the activities of parties that were merged. The timeline shows them before it has run, too.
- `ActivitySubscriber.followConverted` adds the parties a [lead](leads.md) became to the activities about the lead (`relatedTo: [{ type: "Lead", id }]`), which puts them on those parties' timelines.
- `OpportunitySubscriber.noteActivities` tells an [opportunity](opportunities.md) that something was done about it.
