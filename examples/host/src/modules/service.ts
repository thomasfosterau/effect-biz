import * as TicketSalesLink from "@thomasfosterau/effect-biz-orm/service/SalesLink";
import * as Service from "@thomasfosterau/effect-biz-orm/service/Service";
import * as TicketSubscriber from "@thomasfosterau/effect-biz-orm/service/TicketSubscriber";
import * as CannedResponseEvent from "@thomasfosterau/effect-biz/service/CannedResponseEvent";
import * as CannedResponses from "@thomasfosterau/effect-biz/service/CannedResponses";
import * as QueueEvent from "@thomasfosterau/effect-biz/service/QueueEvent";
import * as Queues from "@thomasfosterau/effect-biz/service/Queues";
import * as Ticket from "@thomasfosterau/effect-biz/service/Ticket";
import * as TicketAccess from "@thomasfosterau/effect-biz/service/TicketAccess";
import * as TicketEvent from "@thomasfosterau/effect-biz/service/TicketEvent";
import * as TicketReports from "@thomasfosterau/effect-biz/service/TicketReports";
import * as TicketRouting from "@thomasfosterau/effect-biz/service/TicketRouting";
import * as TicketRoutingEvent from "@thomasfosterau/effect-biz/service/TicketRoutingEvent";
import * as TicketTargets from "@thomasfosterau/effect-biz/service/TicketTargets";
import * as TicketTargetsEvent from "@thomasfosterau/effect-biz/service/TicketTargetsEvent";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Module from "./Module.ts";

const everyday = [TicketAccess.actions, CannedResponses.actions, TicketReports.actions];

export const service = Module.make({
  catalogues: [...everyday, Queues.actions, TicketRouting.actions, TicketTargets.actions],
  staff: [
    // Staff are not to rate their own help: that is for a page that a guest reaches by a link of theirs.
    ...Array.filter(
      Module.every(everyday),
      (id) => id !== TicketAccess.actions.action("rate-as-requester"),
    ),
    // They see the queues that tickets go to, and how soon they are to be answered. Changing either is for admins.
    Queues.actions.action("read"),
    Queues.actions.action("list"),
    TicketRouting.actions.action("read"),
    TicketTargets.actions.action("read"),
  ],
  systems: [
    Service.lookUp,
    TicketSalesLink.lookUp,
    // The website's form, which anybody fills in.
    { name: "website", actions: [TicketAccess.actions.action("open-as-guest")] },
    // What counts which tickets were answered in time, and how they were rated.
    {
      name: TicketReports.NAME,
      actions: [TicketAccess.actions.action("read"), TicketAccess.actions.action("list")],
    },
  ],
  trail: Array.flatten([
    TicketEvent.auditTrail,
    QueueEvent.auditTrail,
    CannedResponseEvent.auditTrail,
    TicketRoutingEvent.auditTrail,
    TicketTargetsEvent.auditTrail,
  ]),
  subscribers: Effect.all(
    [
      TicketSubscriber.repointMerged,
      // Each new ticket, to its queue.
      TicketSubscriber.routeOpened,
      // Which were answered in time and how they were rated, for the reports.
      TicketReports.projectTargets,
      TicketReports.projectRatings,
    ],
    { concurrency: 1 },
  ),
  numbered: [[Ticket.DOCUMENT_TYPE, "T-{#}"]],
});
