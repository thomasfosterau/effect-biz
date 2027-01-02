# Metrics

What core counts for a host to export, such as with an OpenTelemetry layer. Each is an `effect/Metric` counter in the current `MetricRegistry`, and needs no setting up.

| Counter | Counts | Attributes |
| --- | --- | --- |
| `effect_biz_event_deliveries` | Deliveries of [domain events](events.md#dispatching) that a dispatcher settled | `subscriber`; `outcome`: `dispatched`, `retried` or `dead` |
| `effect_biz_unit_of_work_conflicts` | Attempts of a command that lost to another command | `reason`: `conflict` (a guard failed at commit), `overtaken` (a version it read was replaced before its write) or `rolled_back` (by the database) |
| `effect_biz_unit_of_work_exhausted` | Commands that still conflicted on their [last attempt](unit-of-work.md#the-shape-of-a-command) | none |
| `effect_biz_payments_calls` | Calls of a [payments capability](payments.md#capabilities) | `provider`, such as `stripe`; `capability`, such as `Customers`; `outcome`: `success`, the tag of the [error](payments-errors.md), `interrupted` or `defect` |

- **Retries of commands** are the conflicts less the exhausted.
- **A payments call is counted once**, however often the provider's client retried it. What a host calls through Stripe's resource modules, and the calls of a `Stub`, are not counted.
- **No attribute names a tenant, a customer, an amount or an id.** Add what is true of the whole process, such as its environment, with `Metric.CurrentMetricAttributes`.

```ts
import { Console, Effect, Metric } from "effect";
import * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";

// A store that is always overtaken, and a command that gives up after two attempts.
const unitOfWork = UnitOfWork.make(
  UnitOfWork.memoryJournal,
  () =>
    Effect.fail(
      new BizError.ConcurrencyConflict({ entity: "Ticket", id: "t-1", expected: 1, actual: 2 }),
    ),
  { attempts: 2 },
);

const program = Effect.gen(function* () {
  yield* Effect.exit(UnitOfWork.within(unitOfWork, Effect.void));
  const snapshots = yield* Metric.snapshot;
  for (const { id, attributes, state } of snapshots) {
    yield* Console.log(id, attributes, state);
  }
});

await Effect.runPromise(program);
// effect_biz_unit_of_work_conflicts { reason: 'conflict' } { count: 2, incremental: true }
// effect_biz_unit_of_work_exhausted undefined { count: 1, incremental: true }
```
