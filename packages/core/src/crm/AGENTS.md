# `@thomasfosterau/effect-biz/crm`

Customer relationships: leads and what they become, consent to marketing, segments of parties, activities and the timeline, and pipelines of opportunities. Guide: [`docs/crm/`](../../../../docs/crm/).

## Boundary

Imports only core, the party module, the catalogue's `Product` (for its id), effect-jsonapi (an optional peer, from `./HttpApi` alone), effect-domain and effect-auth (an optional peer of core, which this module needs: the services authorise their own commands). It keeps nothing: a provider does, over each service's `make` (`packages/orm/src/crm` is one), and shares the rules in `./ProviderInternal`. Never sales, nor a service or a repository of the catalogue, which a host of the CRM may do without: `Opportunity.productIds` are not looked up. Neither module imports this one. Spam filtering, rate limits and sending email are the host's.

## Invariants

- **`Leads.capture` tells its caller nothing**: a visitor never learns whether they are known. It returns no id, status or lead.
- **A converted lead changes no more**, but for `Repoint`: its party is the record from then on.
- **Conversion changes no stored party but by `Parties.addContact`.** It writes no party itself: `Parties` authorises and records.
- **An event carries ids and codes**, never a name, an address or what somebody wrote. Personal fields carry `PersonalData.annotate`.
- **`make` authorises, then the provider acts.** A lead, an activity or an opportunity is created on `"*"`, as its id is the provider's to give.
- **A new party field on `Lead`, `Activity` or `Opportunity` joins its `Repoint`**, by which a provider follows a merge.
- **No consent record means no consent**, and nothing here infers one: not a conversion, a purchase or a role. A conversion records only what the lead agreed to on a form, with the time it was sent.
- **A withdrawal wins**: over inferred consent, and over any other party's when they are merged. A consent's `changes` only grow, stay in the order they were made, and decide its status whatever order they were recorded in: `internal/consents.ts` puts them so.
- **Only `importChanges` takes a time from its caller**, under its own action, and never a future one.
- **When a party last ordered is asked of the party module's `LastOrders`**, never of sales. With nothing to answer it, the evaluation fails.
- **`Segments.evaluate` returns nobody archived, merged, or without the consent required.** A criterion added to `Segment.Criteria` is checked by each provider, and joins the cases of `packages/orm/tests/crm/segmentsSuite.ts`.
- **The timeline imports no module.** Another module's entries come through the party module's `TimelineSource`. Its order is total (time, source, id), and a cursor names the last entry shown: a change to either keeps the paging cases of `packages/orm/tests/crm/activitiesSuite.ts`.
- **`Activity.at` is settled by the commands** (`Activity.settledAt`), never set by a caller.
- **Nothing that names or reaches a person is a URL parameter**: a search by it is a `POST …/search`.
- **A website's form has its own API groups** (`LeadFormGroup`, `LeadFormRpcs`), which answer with nothing. A command added to a service is added to both `./HttpApi` and `./Rpc`, which stay out of the root.
- **A pipeline's stages are retired, never removed**: opportunities and their history name them.
- **An open opportunity has what its stage requires** when it enters the stage and after each update. A stage that comes to require more changes nothing already in it.
- **A forecast is exact and never adds two currencies.** It rounds nothing; `packages/core/tests/crm/Rules.test.ts` holds the hand-computed fixture.
- **A quotation names its opportunity**, never the other way: the quotes of one are `Quotations.find`'s to list.
- **An aggregate's commands are in `internal/`**, one module for each entity.

## Terms

- **Lead** — somebody who may become a customer. Not a party until it is converted.
- **Enquiry** — one time a lead got in touch, and what they gave then.
- **Open** — a lead being worked: new, contacted or qualified.
- **Conversion** — the party a lead became, and the contact there.
- **Consent** — a party's choice about marketing on one channel, with the evidence.
- **Segment** — a named set of parties: dynamic (saved criteria) or static (listed members).
- **Activity** — something staff did with a party, or are to do.
- **Pipeline** — a company's stages for one way of selling, in order.
- **Opportunity** — a sale hoped for: open, won or lost.
- **Rotting** — an open opportunity with nothing done about it for longer than its stage allows.
- **Timeline** — what every module knows happened with a party, in one order.
