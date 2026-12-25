import { layer } from "@effect/vitest";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Revision from "@thomasfosterau/effect-biz/Revision";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
import { describe, expect, it as test } from "vite-plus/test";
import * as LedgerRpc from "../../src/ledger/Rpc.ts";
import { clients, host, HostApi, signIn } from "./Api.fixtures.ts";
import { amountOf, between, day, inCompany, newChart } from "./fixtures.ts";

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
  Arr.map(steps, ({ data }) => Option.getOrUndefined(data.meta?.revision ?? Option.none()));

describe("the contract", () => {
  test("offers the same commands on both surfaces, and recording on neither", () => {
    const http = Arr.flatMap(R.values(OpenApi.fromApi(HostApi).paths), ({ get, post, patch }) =>
      Arr.map(Arr.filter([get, post, patch], P.isNotUndefined), ({ operationId }) => operationId),
    );
    const rpc = [...LedgerRpc.LedgerRpcs.requests.keys()].toSorted();
    expect(http.toSorted()).toEqual(rpc);
    expect(rpc).toMatchInlineSnapshot(`
      [
        "ledger.account.activity",
        "ledger.account.archive",
        "ledger.account.create",
        "ledger.account.get",
        "ledger.account.list",
        "ledger.account.restore",
        "ledger.account.trial-balance",
        "ledger.account.update",
        "ledger.journal.cancel",
        "ledger.journal.create",
        "ledger.journal.get",
        "ledger.journal.list",
        "ledger.journal.post",
        "ledger.journal.reverse",
        "ledger.journal.update",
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
      expect(Arr.map(found.data, ({ attributes }) => attributes.name)).toEqual(["Everyday"]);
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
      expect(Arr.map(listed, (each) => each.data.length)).toEqual([2, 1, 0]);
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
      expect(Arr.map(steps, ({ revision }) => revision)).toEqual(
        Arr.map(["2", "3", "4", "4"], Option.some),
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
});
