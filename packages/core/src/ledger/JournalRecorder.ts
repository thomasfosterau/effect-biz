/**
 * What the modules above the ledger enter in it: an invoice, a delivery, a
 * payroll. It is a service of its own, as nobody does this by hand, and a
 * provider may offer the one without the other.
 *
 * Record from a subscriber to your module's own event, not in the command
 * itself. A provider may be on the other side of a network, so nothing here
 * is stored together with the caller's own writes: what holds is that a key
 * is posted once, however often it is recorded.
 *
 * A provider makes the service with {@link make}.
 *
 * See {@link JournalRecorder} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as BizError from "../BizError.js";
import { authorizing, refuseIf, validated } from "../internal/service.js";
import type * as Provider from "../Provider.js";
import type { LedgerContext, LedgerError } from "./internal/calling.js";
import * as Journal from "./Journal.js";
import * as Journals from "./Journals.js";

/** What recording gives. */
type Recorded = Effect.Effect<Journal.Journal, LedgerError, LedgerContext>;

/** The recorder's shape. Both of its commands take `journal:record`, on `Journal::"*"`. */
export interface Service {
  /**
   * Posts what a module records for the current company, to control accounts
   * too. A key that was recorded before gives the journal there is, whatever
   * the rest of the input says. A day whose period is closed or locked is
   * moved to the first open one, or refused (`ledger.period-closed`,
   * `ledger.period-locked`), as the company's `latePostings` say: keep the
   * event, and try again once it is reopened.
   */
  readonly record: (input: Journal.RecordInput) => Recorded;
  /**
   * Takes back what a module recorded, once, with a journal that is its
   * opposite. A key that is not recorded yet is `NotFound`: events may arrive
   * out of order, so try again later. It counts on no earlier day than the
   * journal it takes back, and a closed period does as it does for `record`.
   */
  readonly retract: (input: Journal.RetractInput) => Recorded;
}

/**
 * The {@link JournalRecorder} service.
 *
 * @example
 * ```ts
 * import * as Journal from "@thomasfosterau/effect-biz/ledger/Journal";
 * import * as JournalRecorder from "@thomasfosterau/effect-biz/ledger/JournalRecorder";
 *
 * export const recordSale = (sale: { readonly id: string } & Pick<Journal.RecordInput, "date" | "lines">) =>
 *   JournalRecorder.JournalRecorder.use((recorder) =>
 *     recorder.record({
 *       key: `sale/${sale.id}`,
 *       date: sale.date,
 *       description: "Sale",
 *       lines: sale.lines,
 *     }),
 *   );
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class JournalRecorder extends Context.Service<JournalRecorder, Service>()(
  "@effect-biz/ledger/JournalRecorder/JournalRecorder",
) {}

/** What a provider writes of {@link JournalRecorder}. */
export type Implementation = Provider.Methods<Service>;

/** The keys that the ledger records its own journals by, such as those that close a year. */
const reserved = "ledger/";

const checkKey = (field: string, key: Journal.Key) =>
  refuseIf(key.startsWith(reserved), () =>
    BizError.invalid([field], `A key that starts with ${reserved} is the ledger's own`),
  );

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, Journals.actions);
    return {
      record: Effect.fn("JournalRecorder.record")(function* (raw) {
        const input = yield* validated(Journal.RecordInput, raw);
        yield* checkKey("key", input.key);
        yield* authorize("record", "*");
        return yield* provider.record(input);
      }),
      retract: Effect.fn("JournalRecorder.retract")(function* (raw) {
        const input = yield* validated(Journal.RetractInput, raw);
        yield* checkKey("key", input.key);
        yield* checkKey("retracts", input.retracts);
        yield* authorize("record", "*");
        return yield* provider.retract(input);
      }),
    };
  });
