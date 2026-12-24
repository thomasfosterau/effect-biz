# @thomasfosterau/effect-biz-crm

Customer relationships: leads and what they become, consent to marketing, segments of parties, and activities and the timeline. Guide: [`docs/crm/`](../../docs/crm/).

## Boundary

Imports only core, the party package, effect-domain and effect-auth (a required peer: the services authorise their own commands). Never sales, inventory or the catalogue. Spam filtering, rate limits and sending email are the host's.

## Invariants

- **Private until the owner publishes it** (`"private": true`, no changesets). Never remove `private` in a feature PR ([PUBLISHING.md → A new package](../../docs/PUBLISHING.md#a-new-package)).
- **`Leads.capture` tells its caller nothing**: a visitor never learns whether they are known. It returns no id, status or lead.
- **A converted lead changes no more**, but for `Repoint`: its party is the record from then on.
- **A conversion commits as one**: the parties and the lead's change are in one unit of work, at the version the parties were chosen from.
- **Conversion changes no stored party but by `Parties.addContact`.** It writes no party itself: `Parties` authorises and records.
- **An event carries ids and codes**, never a name, an address or what somebody wrote. Personal fields carry `PersonalData.annotate`.
- **A lead names no merged party** once `LeadSubscriber.repointMerged` has run. A new party field on `Lead` joins `Repoint`.
- **`LeadRepository.matches` defines `find`**: a condition added to `LeadQuery` is added there, and to the cases of `tests/leadsSuite.ts`.
- **No consent record means no consent**, and nothing here infers one: not a conversion, a purchase or a role.
- **A withdrawal wins**: over inferred consent, and over any other party's when they are merged. A consent's `changes` only grow.
- **`Segments.evaluate` returns nobody archived, merged, or without the consent required.** A criterion added to `Segment.Criteria` is checked in `src/internal/evaluate.ts` and joins the cases of `tests/segmentsSuite.ts`.
- **A static segment names no merged party** once `SegmentSubscriber.repointMerged` has run, unless it is archived.
- **The timeline imports no module.** Another module's entries come through the party package's `TimelineSource`. Its order is total (time, source, id), and a cursor names the last entry shown: a change to either keeps the paging cases of `tests/activitiesSuite.ts`.
- **`Activity.at` is settled by the commands** (`Activity.settledAt`), never set by a caller.
- **`ActivityRepository.matches` defines `find`**, as for leads.
- **An aggregate's commands are in `src/internal/`**, one module for each entity.

## Terms

- **Lead** — somebody who may become a customer. Not a party until it is converted.
- **Enquiry** — one time a lead got in touch, and what they gave then.
- **Open** — a lead being worked: new, contacted or qualified.
- **Conversion** — the party a lead became, and the contact there.
- **Consent** — a party's choice about marketing on one channel, with the evidence.
- **Segment** — a named set of parties: dynamic (saved criteria) or static (listed members).
- **Activity** — something staff did with a party, or are to do.
- **Timeline** — what every module knows happened with a party, in one order.
