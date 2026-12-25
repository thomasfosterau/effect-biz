# Pipelines and opportunities

An opportunity is a sale a company hopes to make to a [party](../party/parties.md). It moves through the stages of a pipeline until it is won or lost, and the open ones add up to a forecast.

## Pipelines (`./Pipeline`, `./Pipelines`)

A company has as many pipelines as it has ways of selling. Each has stages in order, and each stage has:

- a **probability**: the chance that an opportunity in it is won, which weights the forecast;
- **required fields**: what an opportunity must have before it may enter (`value`, `closeOn`, `contactId`, `owner`, `competitors`, `productIds`);
- **`rotsAfterDays`**: how long one may sit there with nothing done about it.

A stage is never removed, because opportunities and their history name it. Retire it with `isRetired: true` instead: nothing enters it, and what is there stays until it is moved. `update` replaces the whole list of stages, so it can reorder and add too. Leaving one out is refused (`crm.stage-removed`).

## Opportunities (`./Opportunity`, `./Opportunities`)

An opportunity has the party that would buy, a contact there, an owner (a staff account), an expected value and close date, the competitors, the products they are interested in, and the host's own [extension fields](../core/extensions.md). Its `probability` replaces its stage's when somebody knows better. `productIds` are ids of the [catalogue's products](../catalogue/README.md): the CRM keeps them and does not look them up, so that it runs without a catalogue.

```ts
import { BigDecimal, Effect, Option } from "effect";
import * as Currency from "@thomasfosterau/effect-biz/Currency";
import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
import * as Money from "@thomasfosterau/effect-biz/Money";
import * as Percentage from "@thomasfosterau/effect-biz/Percentage";
import * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import * as Party from "@thomasfosterau/effect-biz/party/Party";
import * as Opportunities from "@thomasfosterau/effect-biz/crm/Opportunities";
import * as Pipelines from "@thomasfosterau/effect-biz/crm/Pipelines";

const aud = (amount: string) => Money.make(Decimal.make(amount), Currency.make("AUD"));
const percent = (value: string) => new Percentage.Percentage({ value: Decimal.make(value) });

export const pipelineOfAcme = Effect.gen(function* () {
  const parties = yield* Parties.Parties;
  const pipelines = yield* Pipelines.Pipelines;
  const opportunities = yield* Opportunities.Opportunities;

  const pipeline = yield* pipelines.create({
    name: "New business",
    stages: [
      { name: "Qualified", probability: percent("10"), rotsAfterDays: 14 },
      { name: "Proposal", probability: percent("60"), requiredFields: ["value"] },
    ],
  });
  const proposal = pipeline.stages[1];
  const details = new Party.Organisation({ legalName: "Acme Pty Ltd", tradingNames: [] });
  const acme = yield* parties.create({ details, roles: ["prospect"] });
  const given = { pipelineId: pipeline.id, partyId: acme.id };

  // It starts in the first stage, which needs no value yet.
  const chairs = yield* opportunities.create({ ...given, name: "Forty chairs" });
  if (proposal !== undefined) {
    yield* opportunities.move(chairs.id, { stageId: proposal.id, value: Option.some(aud("5000")) });
  }
  yield* opportunities.create({ ...given, name: "Ten desks", value: aud("2000") });

  const { totals } = yield* opportunities.forecast({ pipelineId: pipeline.id });
  yield* opportunities.win(chairs.id, { reason: "service" });
  return totals.map(
    ({ count, total, weighted }) =>
      `${count}: ${BigDecimal.format(total.amount)}, weighted ${BigDecimal.format(weighted.amount)}`,
  );
});

// Gives ["2: 7000, weighted 3200"].
console.log(Effect.isEffect(pipelineOfAcme)); // true
```

| Call | What it does |
| --- | --- |
| `create` | Opens one, in the first stage that is not retired unless a stage is named. |
| `convertLead` | [Converts a lead](leads.md) and opens one for the party it became, or does neither. |
| `move` | Moves it to another stage, forwards or back, and can give the fields the stage requires. |
| `update` | Changes its other fields. It cannot take away what its stage requires. |
| `win`, `lose`, `reopen` | Close it, with a reason and a note, or open it again. A closed one changes no more. |
| `find` | Lists them, by buyer, owner, stage, close date and more. |
| `findRotting` | Lists the open ones that nothing was done about for longer than their stage allows. |
| `forecast`, `metrics` | Say what they add up to, and how they went. |

Each stage it entered is in its `history`, with when and by whom. Each command records a domain event (`./OpportunityEvent`).

## Quotations

A [quotation](../sales/quotations.md) or a sales order names the opportunity it came of (`opportunityId`), so sales lists an opportunity's quotes: `Quotations.find({ opportunityIds: [id] })`.

Run [`OpportunitySubscriber.winAccepted`](../orm/crm.md#subscribers) and the opportunity is won when the customer accepts one of its quotations (`sales.quotation.accepted`). It records no reason, and it leaves alone an opportunity that is closed or archived. One that was lost stays lost: `reopen` it and `win` it if the sale was made after all.

## The forecast

`forecast` covers a pipeline's open opportunities: all of them, or those of some owners (a person, or a team's members) expected to close between two days. It gives lines in total, for each stage and for each owner. A line has a count, the total, and the total weighted by probability.

- **There is a line for each currency.** Nothing is converted.
- **Amounts are exact**, so a weighted one can have more decimal places than its currency. Round it when you show it.
- An opportunity with no value is in no line, and `unvalued` counts them.
- With a period, one with no close date is left out.

`metrics` covers the opportunities opened within a period: how many were won and lost, how long the won ones took, and for each stage how many entered it, how many went on, and how long they stayed.

Both read every matching opportunity each time they are called.

## What the host runs

In your own database, these [subscribers](../orm/crm.md#subscribers):

- `OpportunitySubscriber.repointMerged` names the survivor in the opportunities of parties that were merged.
- `OpportunitySubscriber.noteActivities` notes an [activity](activities.md) that is done and is about an opportunity (`relatedTo: [{ type: "Opportunity", id }]`), so that it is not rotting.
- `OpportunitySubscriber.winAccepted` wins the opportunity of a quotation that is accepted, if the host uses sales.
