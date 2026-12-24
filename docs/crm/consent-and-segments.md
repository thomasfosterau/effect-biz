# Consent and segments

Before a business sends marketing it needs to know two things: who to send it to, and who has agreed to get it. A **segment** answers the first and a **consent** the second. Neither sends anything: that is the host's.

## Consent (`./Consent`, `./Consents`)

There is one consent for each [party](../party/parties.md) and channel: `email`, `sms`, `phone` or `post`. A party with none has not agreed. The consent holds every change ever made to it: what it became, when, who recorded it, the `source` (where it happened: `checkout`, `unsubscribe-link`) and, for a grant, the version of the wording they agreed to.

| Call | What it does |
| --- | --- |
| `grant` | Records that they agreed, expressly or by inference. |
| `importChanges` | Records what they said before, such as what the last system kept, with the times it was said: none in the future. |
| `unsubscribe` | Records that they want no more, on the channels given or on all of them. It needs no earlier consent. |
| `granted` | Which of some parties may be sent marketing on a channel now. |
| `forParty` | A party's consents, with their history. |

- **A withdrawal beats inferred consent.** After one, only an express grant is taken; anything else fails with `crm.consent-withdrawn`.
- **An inferred grant never replaces an express one**, and the same grant again changes nothing.
- **A consent is what its changes come to in the order they were made**, not the order they were recorded. Importing an old grant leaves a later withdrawal standing, and importing the same change again adds nothing.
- **A converted [lead](leads.md#consent-to-marketing) brings the consent it gave on a form**, dated when the form was sent.
- **Merging parties keeps every "no".** `ConsentSubscriber.absorbMerged` adds the merged parties' consents to the survivor's. If any of them had withdrawn, the survivor has too, and a change with the source `party-merge` says so where the changes alone would not.

Each change records `crm.consent.changed`, for a host that keeps a mailing list elsewhere.

### Consent in Australia

The defaults follow what the regulator asks under the Spam Act 2003 ([ACMA: Avoid sending spam](https://www.acma.gov.au/avoid-sending-spam)). This is not legal advice, and other countries' rules differ.

| ACMA's guidance | Here |
| --- | --- |
| You must be able to prove consent: who gave it, when and how. | Each change keeps its time, actor, source and wording version, and none is ever removed. |
| Express consent is best. It may be inferred from an ongoing relationship, such as a membership, but not from a purchase alone. | `basis` tells them apart, and the host decides. Nothing here infers consent: a new customer has none, nor does a converted lead that agreed to nothing on a form. |
| Honour an unsubscribe within 5 working days. | It takes effect at once for `granted` and for every segment evaluated after it. |
| Unsubscribing takes no fee, no login and no more personal information. | `unsubscribe` takes a party and a source. Have the link carry a signed token the host checks, and run the call as a system principal allowed `consent:unsubscribe`. |
| You cannot send a message to ask for consent: that is marketing too. | Ask on a form, by phone or in person, and record it with `grant`, or as `marketing` on a lead's form. |

Identifying the sender, and keeping the unsubscribe link working for 30 days after a message, are the host's. Telephone marketing has rules of its own, which this does not cover.

## Segments (`./Segment`, `./Segments`)

A segment is a named set of a tenant's parties:

- **Dynamic**, made from `criteria`: who is in it is worked out each time it is evaluated.
- **Static**, made without: it lists its members, up to 5,000, changed with `addMembers` and `removeMembers`.

Every criterion given must hold, and one with several values holds for any of them:

| Criterion | The party |
| --- | --- |
| `kind` | is an organisation, or a person |
| `roles`, `tags` | has one of these |
| `locations` | has an address in one of these countries, or states of them |
| `customerGroups` | is a company's customer in one of these groups |
| `opportunityStages` | is the buyer or the contact of an open [opportunity](opportunities.md) in one of these stages |
| `lastOrdered` | last ordered `atLeastDaysAgo`, `atMostDaysAgo` or both, counted back from the evaluation; one that never ordered is not in it |
| `extensions` | has these values of the host's own [fields](../core/extensions.md): `Segment.where` makes one from an extension's `where` |

`lastOrdered` is answered by the party module's `LastOrders` port. Give `Segments.layer` the sales module's `CustomerOrders.layerLastOrders`, which counts from when the latest order not cancelled was confirmed, or an answer of your own if your orders are elsewhere. With `LastOrders.layerNone`, a segment with this criterion fails with `Unavailable`, rather than coming back empty.

`requiresConsent` names a channel the parties must have agreed to, whoever evaluates the segment. An evaluation can ask for one more. Neither archived parties nor those merged into another are ever returned. `preview` evaluates criteria that are not saved.

```ts
import { Effect, Layer } from "effect";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as LastOrders from "@thomasfosterau/effect-biz/party/LastOrders";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as PartyRepository from "@thomasfosterau/effect-biz/party/PartyRepository";
import * as ProfileRepository from "@thomasfosterau/effect-biz/party/ProfileRepository";
import * as ConsentRepository from "@thomasfosterau/effect-biz/crm/ConsentRepository";
import * as Consents from "@thomasfosterau/effect-biz/crm/Consents";
import * as OpportunityRepository from "@thomasfosterau/effect-biz/crm/OpportunityRepository";
import * as SegmentRepository from "@thomasfosterau/effect-biz/crm/SegmentRepository";
import * as Segments from "@thomasfosterau/effect-biz/crm/Segments";

const program = Effect.gen(function* () {
  const parties = yield* Parties.Parties;
  const consents = yield* Consents.Consents;
  const segments = yield* Segments.Segments;

  const customer = (legalName: string) =>
    parties.create({
      details: new Party.Organisation({ legalName, tradingNames: [] }),
      roles: ["customer"],
    });
  const acme = yield* customer("Acme Pty Ltd");
  const beta = yield* customer("Beta Pty Ltd");
  yield* customer("Gamma Pty Ltd"); // never asked

  const agreed = { channel: "email", basis: "express", source: "checkout" } as const;
  yield* consents.grant(acme.id, { ...agreed, wordingVersion: "2026-01" });
  yield* consents.grant(beta.id, { ...agreed, wordingVersion: "2026-01" });
  yield* consents.unsubscribe(beta.id, { source: "unsubscribe-link" });

  const newsletter = yield* segments.create({
    name: "Customer newsletter",
    criteria: { roles: ["customer"] },
    requiresConsent: "email",
  });
  const { items } = yield* segments.evaluate(newsletter.id);
  return items.map(({ displayName }) => displayName);
});

const layer = Layer.mergeAll(Segments.layer, Consents.layer, Parties.layer).pipe(
  Layer.provide([
    SegmentRepository.layerMemory,
    ConsentRepository.layerMemory,
    OpportunityRepository.layerMemory,
    LastOrders.layerNone, // or the sales module's `CustomerOrders.layerLastOrders`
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
).then(console.log); // ["Acme Pty Ltd"]
```

### Reading every page

A page reads a limited number of parties, so one of a segment few parties match may be short or empty and still have a `nextCursor`. Read on until there is none. A mailing that takes a while to send should ask `Consents.granted` again for each batch just before it goes: somebody may have unsubscribed since the page was read.

## What the host runs and allows

- **Subscribers**: `ConsentSubscriber.absorbMerged` and `SegmentSubscriber.repointMerged`, on its [dispatcher](../core/events.md). A withdrawal made by a merged party reaches the survivor only once the first has run, so run the dispatcher before a mailing.
- **Policies**: `Consents.actions` are on the party (`Party::"<id>"`), so a policy can let people change their own; `consent:list` is on `Party::"*"`. Grant `consent:import` to whoever moves the data only: it records consent with a time of their choosing. `Segments.actions` are on the segment. Evaluating one takes `party:list` too, since it returns parties.
