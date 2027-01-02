# Response targets

A target is how long staff have to answer a [ticket](tickets.md) first, and to resolve it. Each ticket then says when it is due, and staff hear before the time is up and when it is missed. A company that sets none has no due times.

## Example

```ts
import { Effect, Option } from "effect";
import * as Country from "@thomasfosterau/effect-biz/Country";
import * as BusinessHours from "@thomasfosterau/effect-biz/service/BusinessHours";
import * as TicketTargets from "@thomasfosterau/effect-biz/service/TicketTargets";

const day = (day: number) => new BusinessHours.Opening({ day, from: "09:00", to: "17:00" });

// Within an hour when it is urgent or for a VIP, and otherwise within a working day.
export const setUp = Effect.gen(function* () {
  const targets = yield* TicketTargets.TicketTargets;
  yield* targets.configure({
    hours: new BusinessHours.BusinessHours({
      timeZone: "Australia/Sydney",
      openings: [day(1), day(2), day(3), day(4), day(5)],
      holidays: Option.some({ country: Country.CountryCode.make("AU"), subdivision: "NSW" }),
    }),
    targets: [
      { name: "Urgent", when: { priorities: ["urgent"] }, firstResponse: 60, warnBefore: 15 },
      { name: "VIP", when: { customerGroups: ["vip"] }, firstResponse: 60, resolution: 480 },
      { name: "Everything", when: {}, firstResponse: 480, resolution: 2400, warnBefore: 60 },
    ],
  });
});

console.log(Effect.isEffect(setUp)); // true
```

Two things are the host's to run: [the job](#the-job) that says what is near and missed, and the subscriber of [the report](#the-report).

## The hours (`./BusinessHours`)

`openings` are when staff work in a week, in the time of `timeZone`; a day with a break in it has two. Every time in a target is in minutes of those hours, so a ticket opened late on a Friday is due on the Monday. A change to or from daylight saving moves nothing: nine o'clock is nine o'clock.

`holidays` names where the team's public holidays are. Which days those are comes from core's [`HolidayCalendars`](../core/localisation.md), which knows none until the host gives it some; [Australia's](../au/README.md#public-holidays) are ready made. Its weekends are not asked about, as the openings say which days are worked.

The arithmetic is there to use by itself: `BusinessHours.after` is the time some working minutes from now.

## Which target (`./ResponseTargets`)

Targets are tried in order, and the first that a ticket fits is its own. One may ask for `priorities`, and for `customerGroups`: the `group` in the [customer profile](../party/parties.md) of the ticket's organisation with the company, or else in the requester's. A guest is in no group, whoever has their address.

- `firstResponse` and `resolution` are the two times, either of which may be left out. A target with neither is for tickets that are to have no due time.
- `warnBefore` is how long before either is up staff are to hear of it.
- `escalateTo` is the [queue](queues.md) that a ticket moves to when either is missed.

`configure` replaces them all; send a target's `id` back to keep it. `get` is `None` for a company that has set none.

## When a ticket is due (`./ResponseClock`)

Both clocks start when the ticket is opened, and run only while it is `open`:

| When                 | The first answer | The resolution                                 |
| -------------------- | ---------------- | ---------------------------------------------- |
| Staff reply          | is done          | waits, if the ticket now waits on the customer |
| The customer answers |                  | goes on from where it was                      |
| It is resolved       | is done          | is done                                        |
| It is opened again   |                  | goes on from where it was                      |

Time that a clock waits is added to when it is due, to the minute. An internal note is no answer.

`dueAt` on a ticket is the earlier of what is still due. `Tickets.find({ sort: [{ field: "dueAt" }] })` lists what is due first, without the tickets that have nothing due, and `range: { dueAt: { lt } }` what is due by a time.

A ticket that is given another priority gets the target that it then fits, and keeps the time it has used. One that is linked to another requester keeps the target it has, until `applyToOpen`.

**Changing the hours or the targets changes no ticket that is open**, until staff ask for it with `applyToOpen`, which answers with the tickets whose times changed.

## The job

`announceDue` records each time that is near or was missed since it last ran, and moves a ticket to the queue its target names. Run it every few minutes, for each company:

```ts
import { Effect } from "effect";
import * as TicketTargets from "@thomasfosterau/effect-biz/service/TicketTargets";

// As the host's own job, within a tenant and a company.
export const job = TicketTargets.TicketTargets.use(({ announceDue }) => announceDue);

console.log(Effect.isEffect(job)); // true
```

Each time is announced once, also when the job runs twice at once, or late: a time missed while it was away is announced when it is back, or by the command that answers or resolves the ticket. A late job says `missed` and no more of a time it did not warn of. Only the job moves tickets between queues.

## The report

`TicketReports.targets` ([reports](../core/reports.md)) counts targets by `day`, `month`, `kind` (`first-response` or `resolution`), `outcome` (`met` or `missed`), `priority` and `queue`:

```ts
import { Effect } from "effect";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as TicketReports from "@thomasfosterau/effect-biz/service/TicketReports";

// How each queue does with its first answers, month by month.
export const firstAnswers = Effect.gen(function* () {
  const companyId = yield* Tenancy.currentCompany;
  const reports = yield* TicketReports.TicketReports;
  const { items } = yield* reports.targets({
    companyId,
    dimensions: ["month", "queue", "outcome"],
    measures: ["targets"],
    in: { kind: ["first-response"] },
  });
  return items;
});

console.log(TicketReports.Targets.name); // service.targets
```

The day is the one it was met, or the one it was due where it was missed, where the company is. The queue and the priority are those the ticket has now; `queue` is `"none"` for a ticket in no queue. What is still due is not there.

To set it up, keep it somewhere ([in your own database](../orm/service.md#the-reports)), give `TicketReports.projectTargets` to the host's [dispatcher](../core/events.md), and let the system principal `TicketReports.NAME` do `ticket:read` and `ticket:list`. Run `TicketReports.rebuildTargets(companyId)` after the company's time zone changes.

## Who may do it

| Action | Asked by |
| --- | --- |
| `ticket-targets:read`, `ticket-targets:configure` | `get`, `configure`, on `TicketTargets::"*"` |
| `ticket-targets:apply` | `applyToOpen`, on the same |
| `ticket-targets:announce` | `announceDue`, on the same: grant it to the job's principal |
| `ticket-report:read` | `TicketReports.targets`, on the report |

Add `TicketTargets.actions` and `TicketReports.actions` to the host's model. Customers see nothing of targets, in their views or a guest's receipt.

## Events and APIs

`service.ticket.target-near` and `service.ticket.target-missed` say which ticket, which of the two times and when it was due. `service.ticket.retargeted` says that `applyToOpen` changed a ticket, and `service.targets.configured` that a company's targets changed. `service.ticket.queued` follows a miss that moved the ticket.

`HttpApi.TargetGroup` serves `/ticket-targets`, and `HttpApi.ReportGroup` the report at `/tickets/targets`; `Rpc.TargetRpcs` and `Rpc.ReportRpcs` have the same. The staff list takes `sort=dueAt` and `dueBefore`.
