# Customer relationships

Customer relationships for effect-biz. A lead is somebody who may become a customer: capture them from a web form or enter them by hand, work them, and convert them to a party. A consent records whether a party has agreed to marketing on a channel, and a segment is a named set of parties to send it to. An activity is a call, a note or a task, and the timeline shows them beside what other modules know of a party. An opportunity is a sale being worked through the stages of a pipeline, and the open ones add up to a forecast.

Every command and read is authorised by effect-auth's `Authorizer`. Install `@thomasfosterau/effect-auth`, an optional peer of the package.

The guides have complete examples: [leads](leads.md), [consent and segments](consent-and-segments.md), [activities and the timeline](activities.md), [pipelines and opportunities](opportunities.md), [web APIs](apis.md).

It says nothing of who keeps the records. The host provides that:

- **In your own database.** `@thomasfosterau/effect-biz-orm` stores them in Postgres, SQLite or Cloudflare D1. [Its guide](../orm/crm.md) runs the program of the guide to leads.
- **Somewhere else.** Each service has a `make` that takes what a provider does ([Providers](../core/providers.md)).

## Entry points

| Subpath | Purpose |
| --- | --- |
| `./crm/Leads` | The `Leads` service: `create`, `capture`, `update`, `assign`, `setStatus`, `disqualify`, `findDuplicates`, `convert` and the reads, each authorised, validated and recorded; its action catalogue, and `make`, over a provider. |
| `./crm/Lead` | The `Lead` entity, what it holds, the commands' inputs and `LeadQuery`. |
| `./crm/LeadScoring` | The `LeadScoring` port, and `layer`, which scores by the host's rules. |
| `./crm/LeadEvent` | The domain events the commands record. |
| `./crm/Consents` | The `Consents` service: `grant`, `importChanges`, `unsubscribe`, `granted` and `forParty`; its action catalogue and `make`. |
| `./crm/Consent` | The `Consent` entity, its channels and its history of changes. |
| `./crm/Segments` | The `Segments` service: saving dynamic and static segments, and `evaluate`; its action catalogue and `make`. |
| `./crm/Segment` | The `Segment` entity, its criteria, and `where` for the host's own fields. |
| `./crm/Activities` | The `Activities` service: `log`, `plan`, `complete`, `cancel`, `reopen`, `update`, `raiseReminders` and the reads; its action catalogue and `make`. |
| `./crm/Activity` | The `Activity` entity, the commands' inputs and `ActivityQuery`. |
| `./crm/Timeline` | The `Timeline` service: `forParty`, over the provider's activities and the host's `TimelineSource`s; its action catalogue and `make`. |
| `./crm/Pipelines` | The `Pipelines` service: `create`, `update`, `archive`, `restore` and the reads; its action catalogue and `make`. |
| `./crm/Pipeline` | The `Pipeline` entity, its stages, and the commands' inputs. |
| `./crm/Opportunities` | The `Opportunities` service: `create`, `convertLead`, `move`, `update`, `win`, `lose`, `reopen`, `findRotting`, `forecast`, `metrics` and the reads; its action catalogue and `make`. |
| `./crm/Opportunity` | The `Opportunity` entity, the commands' inputs and `OpportunityQuery`. |
| `./crm/Forecast` | What a forecast and a pipeline's metrics hold, and the sums themselves. |
| `./crm/ActivityEvent`, `./crm/ConsentEvent`, `./crm/OpportunityEvent`, `./crm/PipelineEvent`, `./crm/SegmentEvent` | The domain events their commands record. |
| `./crm/HttpApi` | The services over JSON:API, a group for each part. Needs `@thomasfosterau/effect-jsonapi`. |
| `./crm/Rpc` | The services over `effect/rpc`, a group for each part. |
