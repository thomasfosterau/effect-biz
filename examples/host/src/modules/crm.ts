import * as ActivitySubscriber from "@thomasfosterau/effect-biz-orm/crm/ActivitySubscriber";
import * as ConsentSubscriber from "@thomasfosterau/effect-biz-orm/crm/ConsentSubscriber";
import * as Crm from "@thomasfosterau/effect-biz-orm/crm/Crm";
import * as LeadSubscriber from "@thomasfosterau/effect-biz-orm/crm/LeadSubscriber";
import * as OpportunitySubscriber from "@thomasfosterau/effect-biz-orm/crm/OpportunitySubscriber";
import * as SegmentSubscriber from "@thomasfosterau/effect-biz-orm/crm/SegmentSubscriber";
import * as Activities from "@thomasfosterau/effect-biz/crm/Activities";
import * as ActivityEvent from "@thomasfosterau/effect-biz/crm/ActivityEvent";
import * as ConsentEvent from "@thomasfosterau/effect-biz/crm/ConsentEvent";
import * as Consents from "@thomasfosterau/effect-biz/crm/Consents";
import * as LeadEvent from "@thomasfosterau/effect-biz/crm/LeadEvent";
import * as Leads from "@thomasfosterau/effect-biz/crm/Leads";
import * as Opportunities from "@thomasfosterau/effect-biz/crm/Opportunities";
import * as OpportunityEvent from "@thomasfosterau/effect-biz/crm/OpportunityEvent";
import * as PipelineEvent from "@thomasfosterau/effect-biz/crm/PipelineEvent";
import * as Pipelines from "@thomasfosterau/effect-biz/crm/Pipelines";
import * as SegmentEvent from "@thomasfosterau/effect-biz/crm/SegmentEvent";
import * as Segments from "@thomasfosterau/effect-biz/crm/Segments";
import * as Timeline from "@thomasfosterau/effect-biz/crm/Timeline";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Module from "./Module.ts";

/** What staff do every day. */
const daily = [
  Leads.actions,
  Consents.actions,
  Segments.actions,
  Activities.actions,
  Timeline.actions,
  Pipelines.actions,
  Opportunities.actions,
];

export const crm = Module.make({
  catalogues: daily,
  staff: Module.every(daily),
  systems: [
    Crm.lookUp,
    // The website's form, which anybody fills in.
    { name: "website", actions: [Leads.actions.action("capture")] },
  ],
  trail: Array.flatten([
    ActivityEvent.auditTrail,
    ConsentEvent.auditTrail,
    LeadEvent.auditTrail,
    OpportunityEvent.auditTrail,
    PipelineEvent.auditTrail,
    SegmentEvent.auditTrail,
  ]),
  subscribers: Effect.all(
    [
      ActivitySubscriber.repointMerged,
      ConsentSubscriber.absorbMerged,
      LeadSubscriber.repointMerged,
      OpportunitySubscriber.repointMerged,
      SegmentSubscriber.repointMerged,
      ActivitySubscriber.followConverted,
      OpportunitySubscriber.noteActivities,
      OpportunitySubscriber.winAccepted,
    ],
    { concurrency: 1 },
  ),
});
