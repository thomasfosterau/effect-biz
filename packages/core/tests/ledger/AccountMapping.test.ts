import { layer } from "@effect/vitest";
import * as Dispatcher from "@thomasfosterau/effect-biz/Dispatcher";
import * as DomainEvent from "@thomasfosterau/effect-biz/DomainEvent";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Outbox from "@thomasfosterau/effect-biz/Outbox";
import * as Subscriber from "@thomasfosterau/effect-biz/Subscriber";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect, it as test } from "vite-plus/test";
import * as Account from "../../src/ledger/Account.ts";
import * as AccountMapping from "../../src/ledger/AccountMapping.ts";
import * as AccountMappings from "../../src/ledger/AccountMappings.ts";
import * as Accounts from "../../src/ledger/Accounts.ts";
import * as JournalRecorder from "../../src/ledger/JournalRecorder.ts";
import * as Journals from "../../src/ledger/Journals.ts";
import {
  between,
  day,
  host,
  inCompany,
  newAccount,
  newChart,
  takings,
  wrapping,
} from "./fixtures.ts";
import { layerMappings, layerMemory } from "./provider.ts";

const rule = (accountId: string, when: AccountMapping.Facts = {}): AccountMapping.Rule => ({
  purpose: takings,
  when,
  accountId: Account.AccountId.make(accountId),
});

const resolved = (rules: ReadonlyArray<AccountMapping.Rule>, facts?: AccountMapping.Facts) =>
  AccountMapping.resolve(rules, { purpose: takings, ...(facts !== undefined && { facts }) });

const accountIn = (...input: Parameters<typeof resolved>) =>
  Result.map(resolved(...input), ({ accountId }) => accountId);

describe("the account that a mapping gives", () => {
  const rules = [
    rule("rest"),
    rule("warehouse", { warehouse: "north" }),
    rule("category", { productCategory: "wine" }),
    rule("both", { productCategory: "wine", warehouse: "north" }),
    rule("pay", { payItem: "overtime" }),
    rule("party", { partyCategory: "related" }),
    { ...rule("other"), purpose: wrapping },
  ];

  test.each([
    ["nothing", undefined, "rest"],
    ["what no rule is about", { productCategory: "bread" }, "rest"],
    ["one fact", { warehouse: "north" }, "warehouse"],
    [
      "two facts, with a rule for each and for both",
      { productCategory: "wine", warehouse: "north" },
      "both",
    ],
    [
      "two facts, only the second of which has a rule",
      { productCategory: "bread", warehouse: "north" },
      "warehouse",
    ],
    [
      "a fact that counts for more than two others",
      { payItem: "overtime", productCategory: "wine", warehouse: "north" },
      "pay",
    ],
    [
      "who it is with, which counts for less than what it is and more than where",
      { partyCategory: "related", productCategory: "wine" },
      "category",
    ],
    ["who it is with, and where", { partyCategory: "related", warehouse: "north" }, "party"],
  ])("is, for %s, that of the closest rule", (_, facts, expected) => {
    expect(accountIn(rules, facts)).toEqual(Result.succeed(expected));
    expect(accountIn(rules.toReversed(), facts)).toEqual(Result.succeed(expected));
  });

  test("comes with the rules that it was taken over", () => {
    const known = { productCategory: "wine", warehouse: "north" };
    expect(resolved(rules, known)).toEqual(
      Result.succeed({
        accountId: "both",
        rule: rules[3],
        passedOver: [rules[2], rules[1], rules[0]],
      }),
    );
  });

  test("is missing with what would have to be mapped", () => {
    const missing = resolved([rule("wine", { productCategory: "wine" })], {
      productCategory: "bread",
    });
    expect(Result.merge(missing)).toMatchObject({
      code: "ledger.account-mapping-missing",
      reason: "No account is mapped for shop.takings (productCategory bread)",
      details: Option.some({ purpose: takings, productCategory: "bread" }),
    });
  });
});

const mapped = layerMappings.pipe(
  Layer.provideMerge(layerMemory()),
  Layer.provideMerge(Layer.merge(host, Subscriber.layerInboxMemory)),
);

/** What is wrong with each purpose of the shop. */
const problems = Effect.map(
  AccountMappings.AccountMappings.use((mappings) => mappings.readiness({ module: "shop" })),
  ({ isReady, lines }) => ({
    isReady,
    problems: Array.map(lines, (line) => Array.map(line.problems, ({ problem }) => problem)),
  }),
);

const Sold = DomainEvent.make("test.shop.sold", Schema.Struct({}));

layer(mapped, { buildPerTest: true })("What a company maps", (it) => {
  it.effect("is ready once every purpose that is needed has an account for the rest", () =>
    inCompany(
      Effect.gen(function* () {
        const mappings = yield* AccountMappings.AccountMappings;
        const accounts = yield* Accounts.Accounts;
        const { sales, rent } = yield* newChart();
        const bar = yield* newAccount("210", "income");
        expect(yield* problems).toEqual({ isReady: false, problems: [["no-rule"], ["no-rule"]] });
        yield* mappings.set({
          rules: [{ purpose: takings, when: { department: "bar" }, accountId: bar.id }],
        });
        expect(yield* problems).toEqual({
          isReady: false,
          problems: [["no-rule-for-the-rest"], ["no-rule"]],
        });
        yield* mappings.set({ rules: [{ purpose: takings, accountId: sales.id }] });
        expect(yield* problems).toEqual({ isReady: true, problems: [[], ["no-rule"]] });
        yield* accounts.archive(bar.id);
        expect(yield* problems).toEqual({
          isReady: false,
          problems: [["account-archived"], ["no-rule"]],
        });
        yield* mappings.remove({ rules: [{ purpose: takings, when: { department: "bar" } }] });
        // An optional purpose may have no rules, but not wrong ones.
        yield* mappings.set({ rules: [{ purpose: wrapping, accountId: rent.id }] });
        yield* accounts.archive(rent.id);
        expect(yield* problems).toEqual({ isReady: false, problems: [[], ["account-archived"]] });
        const { lines } = yield* mappings.readiness({ module: "another" });
        expect(lines).toEqual([]);
      }),
    ),
  );

  it.effect("names only accounts that can take what is posted", () =>
    inCompany(
      Effect.gen(function* () {
        const mappings = yield* AccountMappings.AccountMappings;
        const { bank, receivable, sales } = yield* newChart();
        const group = yield* newAccount("2", "income", { isGroup: true });
        const refusal = (purpose: AccountMapping.Purpose, accountId: Account.AccountId) =>
          Effect.match(mappings.set({ rules: [{ purpose, accountId }] }), {
            onSuccess: () => "Accepted",
            onFailure: (error) => ("code" in error ? error.code : error._tag),
          });
        expect(yield* refusal(takings, bank.id)).toBe("ledger.other-kind");
        expect(yield* refusal(takings, group.id)).toBe("ledger.account-is-group");
        expect(yield* refusal(takings, Account.AccountId.make("none"))).toBe(
          "ledger.unknown-account",
        );
        expect(yield* refusal(takings, sales.id)).toBe("Accepted");
        // Any kind will do for what no module of the host needs, and a control account for all.
        const unknown = AccountMapping.Purpose.make("kiosk.owed");
        expect(yield* refusal(unknown, receivable.id)).toBe("Accepted");
      }),
    ),
  );

  it.effect("keeps what a module posts waiting until an account is mapped", () =>
    inCompany(
      Effect.gen(function* () {
        const mappings = yield* AccountMappings.AccountMappings;
        const recorder = yield* JournalRecorder.JournalRecorder;
        const journals = yield* Journals.Journals;
        const outbox = yield* Outbox.Outbox;
        const accounts = yield* Accounts.Accounts;
        const { bank, sales } = yield* newChart();
        const posting = Subscriber.make("test.post-sales", [Sold], ({ aggregate }) =>
          Effect.gen(function* () {
            const { accountId } = yield* mappings.resolve({ purpose: takings });
            const income = yield* accounts.get(accountId);
            yield* recorder.record({
              key: `sale/${aggregate.id}`,
              date: day("2026-01-05"),
              description: "Sold",
              lines: between(bank, income, "10"),
            });
          }).pipe(Auth.Authorizer.CurrentPrincipal.provide(Auth.Entity.ref("User", "ana"))),
        );
        yield* UnitOfWork.transaction(
          EventRecorder.record(
            Sold.of({ aggregate: { kind: "Sale", id: "1", version: 1 }, payload: {} }),
          ),
        );
        const dispatcher = yield* Dispatcher.make([yield* posting], { maxAttempts: 1 });
        yield* dispatcher.drain;
        const dead = yield* outbox.deadLetters;
        expect(Array.map(dead, ({ error }) => error.message)).toEqual([
          "ledger.account-mapping-missing: No account is mapped for shop.takings",
        ]);
        expect((yield* journals.find({})).items).toEqual([]);

        yield* mappings.set({ rules: [{ purpose: takings, accountId: sales.id }] });
        yield* Effect.forEach(dead, (each) => outbox.redeliver(each), { concurrency: 1 });
        yield* dispatcher.drain;
        const { items } = yield* journals.find({ keys: ["sale/1"] });
        expect(Array.map(items, ({ status }) => status)).toEqual(["posted"]);
        expect(yield* outbox.deadLetters).toEqual([]);
      }),
    ),
  );
});
