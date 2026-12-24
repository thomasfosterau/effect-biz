import { expect } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Accounts from "../../src/ledger/Accounts.ts";
import * as Journals from "../../src/ledger/Journals.ts";
import {
  asLee,
  atOnce,
  between,
  day,
  inCompany,
  newAccount,
  newChart,
  posted,
  refusalOf,
} from "./fixtures.ts";
import { type Storage, suite } from "./suites.ts";

export const accountsSuite = <E>(storage: Storage<E>): void =>
  suite("Accounts", storage, (test) => {
    test("a code is one account's of the company, in any case, archived or not", () =>
      Effect.gen(function* () {
        const accounts = yield* Accounts.Accounts;
        const { id } = yield* newAccount("a1", "asset");
        const other = yield* newAccount("a2", "asset");
        expect(yield* refusalOf(newAccount("A1", "asset"))).toBe("AlreadyExists");
        expect(yield* refusalOf(accounts.update(other.id, { code: "A1" }))).toBe("AlreadyExists");
        yield* accounts.archive(id);
        expect(yield* refusalOf(newAccount("a1", "asset"))).toBe("AlreadyExists");
        yield* inCompany(newAccount("a1", "asset"));
      }));

    test("two that ask for one code at once: one has it", () =>
      Effect.gen(function* () {
        const outcomes = yield* atOnce(newAccount("100", "asset"));
        expect(outcomes.filter(({ _tag }) => _tag === "Success")).toHaveLength(1);
      }));

    test("an account is in a group of its kind and company, and no group within itself", () =>
      Effect.gen(function* () {
        const accounts = yield* Accounts.Accounts;
        const assets = yield* newAccount("1", "asset", { isGroup: true });
        const current = yield* newAccount("11", "asset", { isGroup: true, parentId: assets.id });
        const bank = yield* newAccount("111", "asset", { parentId: current.id });
        const inside = (parentId: typeof assets.id, kind: "asset" | "income" = "asset") =>
          refusalOf(newAccount("9", kind, { parentId }));
        expect(yield* inside(bank.id)).toBe("ledger.not-a-group");
        expect(yield* inside(assets.id, "income")).toBe("ledger.other-kind");
        const foreign = yield* inCompany(newAccount("1", "asset", { isGroup: true }));
        expect(yield* inside(foreign.id)).toBe("ledger.unknown-account");
        const move = (id: typeof assets.id, parentId: typeof assets.id) =>
          accounts.update(id, { parentId: Option.some(parentId) });
        expect(yield* refusalOf(move(assets.id, current.id))).toBe("ledger.account-within-itself");
        expect(yield* refusalOf(move(assets.id, assets.id))).toBe("ledger.account-within-itself");
        expect((yield* move(bank.id, assets.id)).parentId).toEqual(Option.some(assets.id));
        yield* accounts.archive(current.id);
        expect(yield* inside(current.id)).toBe("ledger.account-archived");
        expect(yield* refusalOf(accounts.update(assets.id, { isControl: true }))).toBe(
          "ledger.group-is-not-control",
        );
      }));

    test("an account is archived once it comes to nothing, and a group once it is empty", () =>
      Effect.gen(function* () {
        const accounts = yield* Accounts.Accounts;
        const journals = yield* Journals.Journals;
        const group = yield* newAccount("1", "asset", { isGroup: true });
        const till = yield* newAccount("11", "asset", { parentId: group.id });
        const { sales } = yield* newChart();
        const { id } = yield* posted(day("2026-01-05"), between(till, sales, "10"));
        expect(yield* refusalOf(accounts.archive(till.id))).toBe("ledger.account-has-balance");
        expect(yield* refusalOf(accounts.archive(group.id))).toBe("ledger.group-not-empty");
        yield* journals.reverse(id, { date: day("2026-01-06") });
        yield* accounts.archive(till.id);
        yield* accounts.archive(group.id);
      }));

    test("it does what the caller may do", () =>
      Effect.gen(function* () {
        const accounts = yield* Accounts.Accounts;
        const { bank } = yield* newChart();
        expect(yield* refusalOf(asLee(accounts.get(bank.id)))).toBe("Forbidden");
        expect(yield* refusalOf(asLee(accounts.archive(bank.id)))).toBe("Forbidden");
      }));
  });
