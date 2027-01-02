import { layer } from "@effect/vitest";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Revision from "@thomasfosterau/effect-biz/Revision";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import { describe, expect, it as test } from "vite-plus/test";
import * as LedgerRpc from "../../src/ledger/Rpc.ts";
import { clients, host, HostApi, signIn } from "./Api.fixtures.ts";
import { amountOf, between, day, inCompany, newAccount, newChart, takings } from "./fixtures.ts";

const headers = {};
const meta = (revision: string) => ({
  revision: Option.some(Revision.Revision.make(revision)),
});
const at = (revision: string) => ({ payload: { meta: meta(revision) } });
const date = day("2026-01-05");

interface Answer {
  readonly data: { readonly meta?: { readonly revision: Option.Option<string> } };
}
const revisionsOf = (steps: ReadonlyArray<Answer>) =>
  Array.map(steps, ({ data }) => Option.getOrUndefined(data.meta?.revision ?? Option.none()));

describe("the contract", () => {
  test("offers the same commands on both surfaces, and recording on neither", () => {
    const http = Array.flatMap(
      Record.values(OpenApi.fromApi(HostApi).paths),
      ({ get, post, patch }) =>
        Array.map(
          Array.filter([get, post, patch], Predicate.isNotUndefined),
          ({ operationId }) => operationId,
        ),
    );
    const rpc = [...LedgerRpc.LedgerRpcs.requests.keys()].toSorted();
    expect(http.toSorted()).toEqual(rpc);
    expect(rpc).toMatchInlineSnapshot(`
      [
        "ledger.account.activity",
        "ledger.account.archive",
        "ledger.account.balance-sheet",
        "ledger.account.by-dimension",
        "ledger.account.cash-flow",
        "ledger.account.create",
        "ledger.account.get",
        "ledger.account.list",
        "ledger.account.profit-and-loss",
        "ledger.account.restore",
        "ledger.account.trial-balance",
        "ledger.account.update",
        "ledger.books.close",
        "ledger.books.close-year",
        "ledger.books.configure",
        "ledger.books.get",
        "ledger.books.lock",
        "ledger.books.reopen",
        "ledger.books.reopen-year",
        "ledger.books.unlock",
        "ledger.books.waiting",
        "ledger.books.year",
        "ledger.journal.cancel",
        "ledger.journal.create",
        "ledger.journal.get",
        "ledger.journal.list",
        "ledger.journal.post",
        "ledger.journal.reverse",
        "ledger.journal.update",
        "ledger.mapping.get",
        "ledger.mapping.readiness",
        "ledger.mapping.remove",
        "ledger.mapping.resolve",
        "ledger.mapping.set",
      ]
    `);
  });
});

layer(host, { buildPerTest: true })("the ledger's surfaces", (it) => {
  it.effect("serves the chart of accounts over HTTP", () =>
    Effect.gen(function* () {
      yield* signIn("ana");
      const { ledger } = (yield* clients).http;
      const { data } = yield* ledger["account.create"]({
        headers,
        payload: {
          data: {
            type: "ledger-accounts",
            attributes: { code: "100", name: "Bank", kind: "asset" },
          },
        },
      });
      const params = { id: data.id };
      const steps = yield* Effect.all(
        [
          ledger["account.update"]({
            params,
            payload: {
              data: {
                type: "ledger-accounts",
                id: data.id,
                attributes: { name: "Everyday" },
                meta: meta("1"),
              },
            },
          }),
          ledger["account.archive"]({ params, ...at("2") }),
          ledger["account.restore"]({ params, ...at("3") }),
          ledger["account.get"]({ params, query: {} }),
        ],
        { concurrency: 1 },
      );
      expect(revisionsOf(steps)).toEqual(["2", "3", "4", "4"]);
      const found = yield* ledger["account.list"]({
        query: { filter: Filter.eq("kind", "asset") },
      });
      expect(Array.map(found.data, ({ attributes }) => attributes.name)).toEqual(["Everyday"]);
    }).pipe(inCompany),
  );

  it.effect("serves journals and what they come to over HTTP", () =>
    Effect.gen(function* () {
      yield* signIn("ana");
      const { ledger } = (yield* clients).http;
      const { bank, sales } = yield* newChart();
      const create = (description: string) =>
        ledger["journal.create"]({
          headers,
          payload: { data: { type: "journals", attributes: { date, description, lines: [] } } },
        });
      const { data } = yield* create("Sold");
      const params = { id: data.id };
      const steps = yield* Effect.all(
        [
          ledger["journal.update"]({
            params,
            payload: {
              data: {
                type: "journals",
                id: data.id,
                attributes: { lines: between(bank, sales, "10") },
                meta: meta("1"),
              },
            },
          }),
          ledger["journal.post"]({ params, ...at("2") }),
          ledger["journal.get"]({ params, query: {} }),
        ],
        { concurrency: 1 },
      );
      expect(revisionsOf(steps)).toEqual(["2", "3", "3"]);
      const { meta: trial } = yield* ledger["account.trial-balance"]({
        payload: { meta: { asAt: date } },
      });
      expect([amountOf(trial.debit), amountOf(trial.credit)]).toEqual(["10", "10"]);
      const back = yield* ledger["journal.reverse"]({
        headers,
        params,
        payload: { meta: { date, ...meta("3") } },
      });
      expect(back.data.attributes.reversesId).toEqual(Option.some(data.id));
      const { meta: activity } = yield* ledger["account.activity"]({
        params: { id: bank.id },
        payload: { meta: { from: date } },
      });
      expect(activity.entries).toHaveLength(2);
      const listed = yield* Effect.all(
        [
          ledger["journal.list"]({ query: { accountId: bank.id } }),
          ledger["journal.list"]({ query: { reversesId: data.id } }),
          ledger["journal.list"]({ query: { sourceId: "none" } }),
        ],
        { concurrency: 1 },
      );
      expect(Array.map(listed, (each) => each.data.length)).toEqual([2, 1, 0]);
      const other = yield* create("Not needed");
      const cancelled = yield* ledger["journal.cancel"]({
        params: { id: other.data.id },
        ...at("1"),
      });
      expect(cancelled.data.attributes.status).toBe("cancelled");
    }).pipe(inCompany),
  );

  it.effect("serves the same over RPC", () =>
    Effect.gen(function* () {
      yield* signIn("ana");
      const { rpc } = yield* clients;
      const { sales } = yield* newChart();
      const bank = yield* rpc["ledger.account.create"]({
        code: "101",
        name: "Bank",
        kind: "asset",
      });
      const { id } = bank;
      const steps = yield* Effect.all(
        [
          rpc["ledger.account.update"]({
            id,
            input: { name: "Everyday" },
            revision: Revision.Revision.make("1"),
          }),
          rpc["ledger.account.archive"]({ id, revision: Revision.Revision.make("2") }),
          rpc["ledger.account.restore"]({ id, revision: Revision.Revision.make("3") }),
          rpc["ledger.account.get"]({ id }),
        ],
        { concurrency: 1 },
      );
      expect(Array.map(steps, ({ revision }) => revision)).toEqual(
        Array.map(["2", "3", "4", "4"], Option.some),
      );
      const accounts = yield* rpc["ledger.account.list"]({
        query: { eq: { code: "101" } },
        page: {},
      });
      expect(accounts.items).toHaveLength(1);
      const draft = yield* rpc["ledger.journal.create"]({ date, description: "Sold", lines: [] });
      yield* rpc["ledger.journal.update"]({
        id: draft.id,
        input: { lines: between(bank, sales, "10") },
        revision: Revision.Revision.make("1"),
      });
      yield* rpc["ledger.journal.post"]({ id: draft.id, revision: Revision.Revision.make("2") });
      const trial = yield* rpc["ledger.account.trial-balance"]({ asAt: date });
      expect(amountOf(trial.debit)).toBe("10");
      yield* rpc["ledger.journal.reverse"]({
        id: draft.id,
        input: { date },
        revision: Revision.Revision.make("3"),
      });
      const activity = yield* rpc["ledger.account.activity"]({ id });
      expect([activity.entries.length, amountOf(activity.closing)]).toEqual([2, "0"]);
      const { items } = yield* rpc["ledger.journal.list"]({
        query: {},
        page: {},
        holding: { accountIds: [id] },
      });
      expect(items).toHaveLength(2);
      expect((yield* rpc["ledger.journal.get"]({ id: draft.id })).status).toBe("posted");
      const other = yield* rpc["ledger.journal.create"]({ description: "Not needed", lines: [] });
      const cancelled = yield* rpc["ledger.journal.cancel"]({
        id: other.id,
        revision: Revision.Revision.make("1"),
      });
      expect(cancelled.status).toBe("cancelled");
      yield* signIn("lee");
      expect((yield* Effect.flip(rpc["ledger.account.get"]({ id })))._tag).toBe("Forbidden");
    }).pipe(inCompany),
  );

  it.effect("serves the closing of periods and years over HTTP and RPC alike", () =>
    Effect.gen(function* () {
      yield* signIn("ana");
      const { http, rpc } = yield* clients;
      const { ledger } = http;
      const { bank, sales } = yield* newChart();
      const kept = yield* newAccount("400", "equity");
      const draft = yield* rpc["ledger.journal.create"]({
        date,
        description: "Sold",
        lines: between(bank, sales, "10"),
      });
      yield* rpc["ledger.journal.post"]({ id: draft.id });
      const [from, to, endsOn] = [day("2026-01-01"), day("2026-01-31"), day("2026-06-30")];
      const overHttp = yield* Effect.all(
        [
          ledger["books.configure"]({
            payload: { meta: { retainedEarningsId: kept.id, ...meta("1") } },
          }),
          ledger["books.lock"]({ payload: { meta: { to, ...meta("2") } } }),
          ledger["books.unlock"]({ payload: { meta: { from, ...meta("3") } } }),
          ledger["books.reopen"]({ payload: { meta: { from, ...meta("4") } } }),
          ledger["books.close"]({ payload: { meta: { to, ...meta("5") } } }),
          ledger["books.close-year"]({ payload: { meta: { endsOn, ...meta("6") } } }),
          ledger["books.reopen-year"]({ payload: { meta: { endsOn, ...meta("7") } } }),
        ],
        { concurrency: 1 },
      );
      expect(revisionsOf(overHttp)).toEqual(["2", "3", "4", "5", "6", "7", "8"]);
      const readAt = (revision: number) => ({ revision: Revision.Revision.make(`${revision}`) });
      const overRpc = yield* Effect.all(
        [
          rpc["ledger.books.configure"]({ input: { latePostings: "refuse" }, ...readAt(8) }),
          rpc["ledger.books.lock"]({ input: { to: endsOn }, ...readAt(9) }),
          rpc["ledger.books.unlock"]({ input: { from }, ...readAt(10) }),
          rpc["ledger.books.reopen"]({ input: { from }, ...readAt(11) }),
          rpc["ledger.books.close"]({ input: { to }, ...readAt(12) }),
          rpc["ledger.books.close-year"]({ input: { endsOn }, ...readAt(13) }),
          rpc["ledger.books.reopen-year"]({ input: { endsOn }, ...readAt(14) }),
        ],
        { concurrency: 1 },
      );
      expect(Array.map(overRpc, ({ closedTo }) => Option.getOrUndefined(closedTo))).toEqual([
        endsOn,
        endsOn,
        endsOn,
        "2025-12-31",
        to,
        endsOn,
        endsOn,
      ]);
      const books = yield* rpc["ledger.books.get"]();
      const listed = yield* ledger["books.get"]({ query: {} });
      expect(Array.map(listed.data, (each) => each.attributes.closedTo)).toEqual([books.closedTo]);
      const { meta: year } = yield* ledger["books.year"]({ payload: { meta: { on: date } } });
      expect(yield* rpc["ledger.books.year"]({ on: date })).toEqual(year);
      const { meta: waiting } = yield* ledger["books.waiting"]({ payload: { meta: { to } } });
      expect(yield* rpc["ledger.books.waiting"]({ to })).toEqual(waiting.postings);
      yield* signIn("lee");
      expect((yield* Effect.flip(rpc["ledger.books.get"]()))._tag).toBe("Forbidden");
    }).pipe(inCompany),
  );

  it.effect("serves the financial statements over HTTP and RPC alike", () =>
    Effect.gen(function* () {
      yield* signIn("ana");
      const { http, rpc } = yield* clients;
      const { ledger } = http;
      const { bank, sales } = yield* newChart();
      const { id } = yield* rpc["ledger.journal.create"]({
        date,
        description: "Sold",
        lines: between(bank, sales, "10"),
      });
      yield* rpc["ledger.journal.post"]({ id });
      const before = day("2026-01-04");
      const days = { to: date, comparedWith: [{ from: before, to: before }] };
      const { meta: earned } = yield* ledger["account.profit-and-loss"]({
        payload: { meta: days },
      });
      expect(Array.map(earned.profit, amountOf)).toEqual(["10", "0"]);
      // From the first day of the fiscal year, as none is given.
      expect(Array.map(earned.periods, ({ from }) => from)).toEqual(["2025-07-01", before]);
      const { periods, profit } = yield* rpc["ledger.account.profit-and-loss"](days);
      expect([periods, Array.map(profit, amountOf)]).toEqual([earned.periods, ["10", "0"]]);
      const asAt = { asAt: date, comparedWith: [before] };
      const { meta: position } = yield* ledger["account.balance-sheet"]({
        payload: { meta: asAt },
      });
      expect(Array.map(position.netAssets, amountOf)).toEqual(["10", "0"]);
      const { assets, netAssets } = yield* rpc["ledger.account.balance-sheet"](asAt);
      expect([assets.rows.length, Array.map(netAssets, amountOf)]).toEqual([1, ["10", "0"]]);
      const { data: marked } = yield* ledger["account.update"]({
        params: { id: bank.id },
        payload: {
          data: {
            type: "ledger-accounts",
            id: bank.id,
            attributes: { cashFlow: Option.some("cash") },
            meta: { revision: bank.revision },
          },
        },
      });
      expect(marked.attributes.cashFlow).toEqual(Option.some("cash"));
      const { meta: flow } = yield* ledger["account.cash-flow"]({ payload: { meta: days } });
      expect(Array.map(flow.change, amountOf)).toEqual(["10", "0"]);
      const { closing } = yield* rpc["ledger.account.cash-flow"](days);
      expect(Array.map(closing, amountOf)).toEqual(["10", "0"]);
      yield* signIn("lee");
      expect((yield* Effect.flip(rpc["ledger.account.balance-sheet"]({})))._tag).toBe("Forbidden");
    }).pipe(inCompany),
  );

  it.effect("serves the account mapping over HTTP and RPC alike", () =>
    Effect.gen(function* () {
      yield* signIn("ana");
      const { http, rpc } = yield* clients;
      const { ledger } = http;
      const { sales } = yield* newChart();
      const when = { department: "bar" };
      const rule = { purpose: takings, when, accountId: sales.id };
      const readAt = (revision: string) => ({ revision: Revision.Revision.make(revision) });
      const overHttp = yield* Effect.all(
        [
          ledger["mapping.set"]({ payload: { meta: { rules: [rule], ...meta("1") } } }),
          ledger["mapping.remove"]({
            payload: { meta: { rules: [{ purpose: takings, when }], ...meta("2") } },
          }),
        ],
        { concurrency: 1 },
      );
      expect(revisionsOf(overHttp)).toEqual(["2", "3"]);
      yield* rpc["ledger.mapping.set"]({
        input: { rules: [rule, { purpose: takings, accountId: sales.id }] },
        ...readAt("3"),
      });
      const mapping = yield* rpc["ledger.mapping.remove"]({
        input: { rules: [{ purpose: takings }] },
        ...readAt("4"),
      });
      expect(mapping.rules).toEqual([rule]);
      const listed = yield* ledger["mapping.get"]({ query: {} });
      expect(Array.map(listed.data, ({ attributes }) => attributes.rules)).toEqual([[rule]]);
      expect(yield* rpc["ledger.mapping.get"]()).toEqual(mapping);
      const asked = { purpose: takings, facts: { department: "bar" } };
      const { meta: resolved } = yield* ledger["mapping.resolve"]({ payload: { meta: asked } });
      expect(resolved.accountId).toBe(sales.id);
      expect(yield* rpc["ledger.mapping.resolve"](asked)).toEqual(resolved);
      const { meta: readiness } = yield* ledger["mapping.readiness"]({ payload: { meta: {} } });
      expect(readiness.isReady).toBe(false);
      expect(yield* rpc["ledger.mapping.readiness"]({})).toEqual(readiness);
    }).pipe(inCompany),
  );
});
