# Reports

How a module offers a report: **it declares what may be asked, a subscriber writes the rows that are added up, and one typed request answers it**. The host's own analytics are not its job: [forward the events](events.md) for those.

| Module | What it holds |
| --- | --- |
| `./Report` | `make` (a report's dimensions and measures), `Request` and `Row`, the `Store` port, and `subscriber` and `rebuild`, which write its facts. |
| `@thomasfosterau/effect-biz-orm/Reports` | `declare` and `make`: the table of a report's facts, and the store over it ([guide](../orm/README.md#a-report)). |

The reports there are: [what stock moved](../inventory/reports.md) and [what customers ordered](../sales/reports.md).

## Declaring one

```ts
import { Schema } from "effect";
import * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import * as Report from "@thomasfosterau/effect-biz/Report";

export const Takings = Report.make("example.takings", {
  dimensions: { day: CalendarDate.CalendarDate, shop: Schema.String, currency: Schema.String },
  measures: {
    // Dollars and euros don't add up.
    taken: Report.sum(["currency"]),
    sales: Report.count,
  },
});

const isRequest = Schema.is(Report.requestOf(Takings));
const companyId = "0190a6e4-1c2d-7abc-8def-0123456789ab";
console.log(isRequest({ companyId, dimensions: ["day", "currency"], measures: ["taken"] })); // true
console.log(isRequest({ companyId, dimensions: ["till"], measures: ["taken"] })); // false
```

- **A dimension** is a schema that encodes to text, in the order that a range means: a day, a month, an id, a code. Never a name or an address, which would be personal data kept twice. `Report.Month` is a month, and `Report.optional` is for what not every fact has, such as the product of a line that is only described.
- **A measure** is `sum`, exact, or `count`. Name in `sum`'s `within` the dimensions whose values can't be added up together: a request that would is a `ValidationError`.
- **There is no average.** It would have to be rounded, so ask for the sum and the count, and divide by your own `RoundingPolicy`.
- **The report's name and those of its dimensions and measures** are kept by providers and named in policies, so they never change.

## Asking

A `Request` names a company, what to group by (`dimensions`), what to add up (`measures`), and which facts: `in` has up to 50 values of dimensions, `range` has bounds. Only what it names is in its rows. They are in the order of the dimensions, and come in [pages](repositories.md). With no dimensions there is one row, the total.

## Writing its facts

A **fact** is a row that is added up: a value of each dimension, and an amount of each sum. Facts are kept under the record they are of, such as a stock move, and writing a record's facts replaces those that were there. So it doesn't matter that an event arrives twice, late, or while the report is rebuilt.

A `Projection` says how a module's records become facts:

- **`changed`** gives the records that an event is about, with their facts. Read them from the module's own service, and don't take them from the event: then a rebuild writes the same.
- **`replay`** gives all of a company's records, a page at a time.

`Report.subscriber` makes its subscriber, for the host's `Dispatcher`. The inbox keeps which events it has handled. `Report.rebuild` writes every record's facts again, for a host that had records before it had the report, or when a module changes what its facts are. It reads the module's records and not its events, which `SqlOutbox.purge` may have removed. A record that is no longer there keeps its facts, so use this for records that are only added or changed.

The service of a module authorises the request, calls `Report.check`, and asks the `Store`. A store authorises nobody, so never serve one.
