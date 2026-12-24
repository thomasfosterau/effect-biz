# Leads

A lead is somebody who may become a customer. It is not a [party](../party/parties.md) yet: most leads never become customers, and what they typed into a form is not worth trusting. Converting one makes it a party, or links it to the party it turns out to be.

## What a lead holds (`./Lead`)

- **Who they are**: a person's name, an organisation's name, an email address and a phone number. One of the four is enough.
- **Where they came from**: `web-form`, `referral`, `event`, `import`, or a host's own source in kebab case.
- **How far they have got**: `new`, `contacted` and `qualified` are open; `disqualified` has a reason; `converted` is final.
- **Every enquiry**, with what they gave each time, up to the latest 50. The last to agree to marketing on each channel is kept however old it is.
- **An owner** (a staff account), a **score** from 0 to 100, and the host's own [extension fields](../core/extensions.md).

A lead belongs to the company it was captured for.

## Capturing and converting

```ts
import { Effect, Layer, Option } from "effect";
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
import * as Lead from "@thomasfosterau/effect-biz/crm/Lead";
import * as ConsentRepository from "@thomasfosterau/effect-biz/crm/ConsentRepository";
import * as LeadRepository from "@thomasfosterau/effect-biz/crm/LeadRepository";
import * as Leads from "@thomasfosterau/effect-biz/crm/Leads";
import * as LeadScoring from "@thomasfosterau/effect-biz/crm/LeadScoring";

// The web form may capture leads and do nothing else; Ana, in sales, does the rest.
const webForm = Auth.System.ref("web-form");
const ana = Auth.Entity.ref("User", "ana");
const { eq, isType, permit } = Auth.Policy;
const policies = [
  permit({
    id: "form-captures",
    principal: eq(webForm),
    action: eq(Auth.Entity.ref("Action", Leads.actions.action("capture"))),
    resource: isType(Lead.ENTITY),
  }),
  permit({ id: "sales-leads", principal: eq(ana), resource: isType(Lead.ENTITY) }),
  permit({ id: "sales-parties", principal: eq(ana), resource: isType(Party.ENTITY) }),
];
const model = Authorization.model({
  principals: ["User", "System"],
  catalogues: [Leads.actions, Parties.actions],
});

const layer = Leads.layer.pipe(
  Layer.provideMerge(Parties.layer),
  Layer.provide([
    ConsentRepository.layerMemory,
    LeadRepository.layerMemory,
    PartyRepository.layerMemory,
    ProfileRepository.layerMemory,
    UnitOfWork.layerMemory,
    EventRecorder.layer.pipe(Layer.provide(Outbox.layerMemory)),
    Localisation.layerDefault,
    Extension.layerEmpty,
    LeadScoring.layer([
      { name: "business", points: 30, when: (lead) => Option.isSome(lead.organisationName) },
      { name: "keen", points: 20, when: (lead) => lead.enquiries.length > 1 },
    ]),
    Auth.Authorizer.Authorizer.layer({ policies, model }),
  ]),
  Layer.provide(Id.layer),
);

const enquiry = {
  person: { givenName: "Sam", familyName: "Lee" },
  organisationName: "Acme Pty Ltd",
  email: "sam@acme.example",
  source: "web-form",
};

const program = Effect.gen(function* () {
  const leads = yield* Leads.Leads;
  const parties = yield* Parties.Parties;
  const asForm = Auth.Authorizer.CurrentPrincipal.provide(webForm);

  // Sam sends the form twice, and is one lead.
  yield* leads.capture({ ...enquiry, message: "How much is it?" }).pipe(asForm);
  yield* leads.capture({ ...enquiry, message: "Any news?" }).pipe(asForm);
  const { items } = yield* leads.find({ isOpen: true });
  const lead = yield* Effect.fromNullishOr(items[0]);
  console.log(items.length, lead.enquiries.length, lead.score); // 1 2 50

  yield* leads.setStatus(lead.id, "qualified");
  const converted = yield* leads.convert(lead.id);
  const { partyId, contactId } = yield* Effect.fromOption(converted.conversion);
  const contact = yield* parties.get(yield* Effect.fromOption(contactId));
  return [(yield* parties.get(partyId)).displayName, contact.displayName];
});

Effect.runPromise(
  program.pipe(
    Effect.provide(layer),
    Tenancy.withCompany(Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0123456789ac")),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Authorization.withActor(),
    Auth.Authorizer.CurrentPrincipal.provide(ana),
  ),
).then(console.log); // ["Acme Pty Ltd", "Sam Lee"]
```

## Web forms

`capture` is for the host's own form. It validates what was typed, and looks for an open lead of the same company with the same email address, or with the same phone number when the two have no addresses to tell them apart. If there is one, it adds the enquiry to it and fills the gaps in its details; a detail the lead has already stays, and the new one is kept with the enquiry.

It returns nothing in either case, so a visitor can't find out who is known. Run it as a system principal of the host's (`Auth.System.ref("web-form")`) that may do nothing else. Keeping out spam and limiting how often the form is sent are the host's. Two copies of a form sent at the same moment can become two leads: `findDuplicates` shows each to the other.

`create` is for staff. It looks for nobody, and returns the lead.

### Consent to marketing

A form with a box to tick passes what was agreed to as `marketing`: the `channels`, the `wordingVersion` they read and the `source`. Leave it out when nothing was ticked. The enquiry keeps it with its time.

```ts
import { Schema } from "effect";
import * as Lead from "@thomasfosterau/effect-biz/crm/Lead";

const input = Schema.decodeUnknownSync(Lead.CaptureInput)({
  email: "sam@acme.example",
  source: "web-form",
  marketing: { channels: ["email"], wordingVersion: "2026-01", source: "contact-form" },
});
console.log(input.marketing?.channels); // ["email"]
```

A lead has no [consent](consent-and-segments.md) of its own, and is in no segment. Converting it grants the person's (or the organisation's, when there is no person) from every enquiry that agreed, as express consent, dated when the form was sent. If the party has withdrawn since, that stands.

## Scoring (`./LeadScoring`)

`LeadScoring.layer` adds the points of every rule that holds, and keeps the total between 0 and 100. A lead is scored when it is captured, enquires again or is updated. After changing the rules, call `rescore` on the leads that matter. To score them another way, provide the `LeadScoring` service yourself. `find({ sort: [{ field: "score", direction: "desc" }] })` lists the most promising first.

## Converting

`convert` makes a lead a customer, in one unit of work: an organisation with the person as its contact, or whichever of the two the lead names. For each side:

- **Left out**, it takes the likeliest stored party when that scores at least 0.75 in the party module's [duplicate detection](../party/parties.md#duplicates-and-merging), and otherwise creates one. A person with the same name alone is not enough; one with the same name and email address is.
- **A party's id** links that party. If it has been merged, the survivor is linked.
- **`"new"`** creates one, whoever is stored already.

`findDuplicates` shows staff the candidates first, with their scores, and the other leads with the same address or number. A stored party is never changed, except that the person becomes a contact of the organisation. New parties get the role `prospect` (the organisation, or a person alone) and `contact`. The lead's extension fields stay on the lead.

`convert` works through `Parties`, so its caller needs `party:list` and, for what it does, `party:create`, `party:read` or `party:update`.

## When parties are merged

Give `LeadSubscriber.repointMerged` to the host's [`Dispatcher`](../core/events.md). When parties are merged, it moves the leads that became one of them to the survivor, so `find({ party })` finds them all.

## Events (`./LeadEvent`)

`crm.lead.captured`, `.enquired`, `.updated`, `.assigned`, `.status-changed`, `.disqualified`, `.converted` and `.repointed`. Each carries ids and codes, never a name, an address or a message. `crm.lead.converted` lists in `createdIds` the parties that are new.
