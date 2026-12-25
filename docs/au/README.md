# Australia

What is particular to Australia, behind the ports of the other modules. Import it only in applications that need it.

## Exchange rates (`./au/ReserveBank`)

`ReserveBank.layer` is the `RateSource` that [exchange rates](../exchange-rates/README.md#importing-ratesource) are imported from. It reads the [Reserve Bank of Australia's daily rates](https://www.rba.gov.au/statistics/frequency/exchange-rates.html), with the host's `HttpClient`:

```ts
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import * as ReserveBank from "@thomasfosterau/effect-biz/au/ReserveBank";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as RateEntries from "@thomasfosterau/effect-biz/exchange-rates/RateEntries";

// Provide it to the layer that stores the rates, in place of `RateSource.layerNone`.
export const source = ReserveBank.layer.pipe(Layer.provide(FetchHttpClient.layer));

// Run it every evening.
export const importDay = (on: CalendarDate.CalendarDate) =>
  RateEntries.RateEntries.use((rates) => rates.import({ on }));

console.log(
  Layer.isLayer(source),
  Effect.isEffect(importDay(CalendarDate.CalendarDate.make("2026-06-30"))),
); // true true
```

- **What it has.** What one Australian dollar is worth in some twenty currencies at 4 pm in Sydney. There is no rate between two others, and none is worked out through the dollar.
- **When.** The bank publishes a day's rates at about 4.30 pm. Until then the day has none, as weekends and public holidays never do, and the import enters nothing. Importing the last few days each evening catches a run that was missed.
- **How far back.** The table starts in January 2023. An earlier day is `Unsupported`: enter its rates by hand.
- **What they are.** The bank calls them indicative. Check that the tax office and your auditor accept them for what you convert.

## Entry points

| Subpath            | Purpose                                                     |
| ------------------ | ----------------------------------------------------------- |
| `./au/ReserveBank` | The Reserve Bank's daily exchange rates, as a `RateSource`. |
