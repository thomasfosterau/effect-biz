import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as Company from "@thomasfosterau/effect-biz/Company";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import type * as Account from "../../src/ledger/Account.ts";
import * as AccountMapping from "../../src/ledger/AccountMapping.ts";
import * as AccountMappings from "../../src/ledger/AccountMappings.ts";
import * as Accounts from "../../src/ledger/Accounts.ts";
import * as Balances from "../../src/ledger/Balances.ts";
import * as Journal from "../../src/ledger/Journal.ts";
import * as Journals from "../../src/ledger/Journals.ts";
import type * as Period from "../../src/ledger/Period.ts";
import * as Periods from "../../src/ledger/Periods.ts";
import * as PostingNeeds from "../../src/ledger/PostingNeeds.ts";
import * as WaitingPostings from "../../src/ledger/WaitingPostings.ts";
import { money } from "../catalogue/fixtures.ts";
import { inCompanyWith } from "../company.fixtures.ts";

export { day } from "../catalogue/fixtures.ts";
export { amountOf, asKim, asLee } from "../company.fixtures.ts";

const catalogues = [
  Accounts.actions,
  AccountMappings.actions,
  Journals.actions,
  Balances.actions,
  Periods.actions,
];

const { eq, isType } = Auth.Policy;

/** Ana does everything, Kim everything but post to a closed period; Lee does nothing. */
const policies = [
  ...Array.flatMap(catalogues, ({ entityType }) =>
    Array.map(["ana", "kim"], (user) =>
      Auth.Policy.permit({
        id: `${user}-manages-${entityType}`,
        principal: eq(Auth.Entity.ref("User", user)),
        resource: isType(entityType),
      }),
    ),
  ),
  Auth.Policy.forbid({
    id: "kim-posts-to-open-periods",
    principal: eq(Auth.Entity.ref("User", "kim")),
    action: eq(Auth.Entity.ref("Action", Periods.actions.action("post-closed"))),
  }),
];

/** What the test's module, a shop, posts to accounts for. */
export const takings = AccountMapping.Purpose.make("shop.takings");
export const wrapping = AccountMapping.Purpose.make("shop.wrapping");

const needs: ReadonlyArray<AccountMapping.Need> = [
  { module: "shop", purpose: takings, kinds: ["income"], isOptional: false },
  { module: "shop", purpose: wrapping, kinds: ["expense"], isOptional: true },
];

const model = Authorization.model({ principals: ["User"], catalogues });

/** What waits to be posted: nothing, unless a test says so. */
export class Waiting extends Context.Service<Waiting, Ref.Ref<ReadonlyArray<Period.Waiting>>>()(
  "test/ledger/Waiting",
) {}

const waitingPostings = Layer.effect(
  WaitingPostings.WaitingPostings,
  Effect.map(Effect.service(Waiting), (waiting) => ({
    list: (to) =>
      Effect.map(
        Ref.get(waiting),
        Array.filter(({ date }) =>
          Option.match(date, { onNone: () => true, onSome: (on) => on <= to }),
        ),
      ),
  })),
).pipe(Layer.provideMerge(Layer.effect(Waiting, Ref.make<ReadonlyArray<Period.Waiting>>([]))));

/** Who may do what, and the companies there are. */
export const host = Layer.mergeAll(
  Layer.orDie(Auth.Authorizer.Authorizer.layer({ policies, model })),
  EventRecorder.layer,
  NumberSequence.layerMemory,
  waitingPostings,
  PostingNeeds.layer(needs),
).pipe(
  Layer.provideMerge(Outbox.layerMemory),
  Layer.provideMerge(Layer.merge(Company.layerMemory, UnitOfWork.layerMemory)),
  Layer.provideMerge(Id.layerSequential),
);

/** Runs a case as Ana, for a new company. */
export const inCompany = inCompanyWith([]);

/** Adds an account whose name is its code. */
export const newAccount = Effect.fnUntraced(function* (
  code: string,
  kind: Account.Kind,
  input: Partial<Account.CreateInput> = {},
) {
  const accounts = yield* Accounts.Accounts;
  return yield* accounts.create({ code, name: code, kind, ...input });
});

/** A bank account, what is sold, what is spent, and what customers owe, which a module keeps. */
export const newChart = Effect.fnUntraced(function* () {
  return {
    bank: yield* newAccount("100", "asset"),
    receivable: yield* newAccount("110", "asset", { isControl: true }),
    sales: yield* newAccount("200", "income"),
    rent: yield* newAccount("300", "expense"),
  };
});

type Amounts = readonly [debit: Account.Account, credit: Account.Account, amount: string];

/** Lines that debit one account and credit another. */
export const between = (...[debit, credit, amount]: Amounts): ReadonlyArray<Journal.LineInput> => [
  { accountId: debit.id, side: "debit", amount: money(amount) },
  { accountId: credit.id, side: "credit", amount: money(amount) },
];
