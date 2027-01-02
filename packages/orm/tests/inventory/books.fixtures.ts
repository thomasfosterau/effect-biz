/** Inventory beside a ledger, for the suites of what joins them. */
import * as Auth from "@thomasfosterau/effect-auth";
import * as DailyJournals from "@thomasfosterau/effect-biz/inventory/DailyJournals";
import * as LedgerLink from "@thomasfosterau/effect-biz/inventory/LedgerLink";
import * as Stock from "@thomasfosterau/effect-biz/inventory/Stock";
import type * as Account from "@thomasfosterau/effect-biz/ledger/Account";
import type * as AccountMapping from "@thomasfosterau/effect-biz/ledger/AccountMapping";
import * as AccountMappings from "@thomasfosterau/effect-biz/ledger/AccountMappings";
import * as Accounts from "@thomasfosterau/effect-biz/ledger/Accounts";
import * as Balances from "@thomasfosterau/effect-biz/ledger/Balances";
import * as Journals from "@thomasfosterau/effect-biz/ledger/Journals";
import * as Periods from "@thomasfosterau/effect-biz/ledger/Periods";
import * as PostingNeeds from "@thomasfosterau/effect-biz/ledger/PostingNeeds";
import * as WaitingPostings from "@thomasfosterau/effect-biz/ledger/WaitingPostings";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as SqlDailyJournals from "../../src/inventory/DailyJournals.ts";
import * as SqlAccountMappings from "../../src/ledger/AccountMappings.ts";
import * as Ledger from "../../src/ledger/Ledger.ts";
import { amountOf, handleAll, newShelf, servicesOver } from "./fixtures.ts";
import type { Database } from "../databases.ts";
import { storesIn } from "./sql.ts";

/** All that the subscriber may do. */
const grants = Array.map(
  [
    Stock.actions.action("read"),
    AccountMappings.actions.action("read"),
    Journals.actions.action("record"),
  ],
  (id) =>
    Auth.Policy.permit({
      id: `system-${id}`,
      principal: Auth.Policy.eq(Auth.System.ref(LedgerLink.NAME)),
      action: Auth.Policy.eq(Auth.Entity.ref("Action", id)),
    }),
);

/** What a suite keeps in the same database, and what may be done with it. */
interface Beside {
  readonly modules?: Parameters<typeof storesIn>[1];
  readonly catalogues?: Parameters<typeof servicesOver>[2];
  readonly policies?: Parameters<typeof servicesOver>[3];
}

/** Inventory and a ledger on one database, for companies that may choose one journal a day. */
export const booksOver = <E>(
  database: Layer.Layer<Database, E>,
  { modules = [], catalogues = [], policies = [] }: Beside = {},
) =>
  SqlAccountMappings.layer.pipe(
    Layer.provideMerge(Ledger.layer),
    Layer.provide(PostingNeeds.layer(LedgerLink.needs)),
    Layer.provide(
      Layer.unwrap(
        Effect.map(LedgerLink.posterAsChosen, (poster) => WaitingPostings.layer([poster])),
      ),
    ),
    Layer.provideMerge(SqlDailyJournals.layer),
    Layer.provideMerge(
      servicesOver(
        storesIn(database, [
          Ledger.module,
          SqlAccountMappings.module,
          SqlDailyJournals.module,
          ...modules,
        ]),
        undefined,
        [
          Accounts.actions,
          AccountMappings.actions,
          Journals.actions,
          Balances.actions,
          Periods.actions,
          DailyJournals.actions,
          ...catalogues,
        ],
        [...grants, ...policies],
      ),
    ),
  );

/** An account for a purpose, named for it. */
export const newAccount = (name: string, kind: Account.Kind) =>
  Accounts.Accounts.use((accounts) => accounts.create({ code: name, name, kind, isControl: true }));

/** Maps an account of its own to each purpose, but for those named. */
export const mapAccounts = Effect.fnUntraced(function* (
  but: ReadonlyArray<AccountMapping.Purpose> = [],
) {
  const mappings = yield* AccountMappings.AccountMappings;
  const rules = yield* Effect.forEach(
    Array.filter(LedgerLink.needs, ({ purpose }) => !Array.contains(but, purpose)),
    ({ purpose, kinds }) =>
      Effect.map(
        newAccount(purpose.replace("inventory.", ""), Array.headNonEmpty(kinds)),
        ({ id: accountId }) => ({ purpose, accountId }),
      ),
    { concurrency: 1 },
  );
  yield* mappings.set({ rules });
});

/** A shelf of a company whose every purpose has an account. */
export const newBooks = Effect.fnUntraced(function* (...input: Parameters<typeof newShelf>) {
  yield* mapAccounts();
  return yield* newShelf(...input);
});

/** What stock is worth, what the ledger says, and how many documents they do not agree on. */
export const compared = Effect.fnUntraced(function* (input?: LedgerLink.ReconcileInput) {
  const { valuation, ledger, differences } = yield* LedgerLink.reconcile(input);

  return [amountOf(valuation), amountOf(ledger), differences.length];
});

/**
 * Posts what waits, and gives each journal: `"Stock: receipt | stock 40 | goods-received -40"`.
 * A line with dimensions names them: `"scrap (project) 4"`.
 */
export const booked = Effect.fnUntraced(function* () {
  const journals = yield* Journals.Journals;
  const { items: accounts } = yield* Accounts.Accounts.use(({ find }) => find({}));
  const nameOf = (id: Account.AccountId) =>
    Option.match(
      Array.findFirst(accounts, (each) => each.id === id),
      { onNone: () => id, onSome: ({ name }) => name },
    );
  const events = yield* handleAll(yield* LedgerLink.postValuations);
  const posted = yield* Effect.forEach(
    events,
    ({ aggregate }) => journals.find({ keys: [`inventory.valuation/${aggregate.id}`] }),
    { concurrency: 1 },
  );

  return Array.map(
    Array.flatMap(posted, ({ items }) => items),
    ({ description, lines }) =>
      Array.join(
        [
          description,
          ...Array.map(
            lines,
            ({ accountId, side, amount, dimensions }) =>
              `${nameOf(accountId)}${Array.join(
                Array.map(Record.keys(dimensions), (code) => ` (${code})`),
                "",
              )} ${side === "debit" ? "" : "-"}${amountOf(amount)}`,
          ),
        ],
        " | ",
      ),
  );
});
