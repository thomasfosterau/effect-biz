/** Unit: both surfaces ask the same of the services, whatever provider is beneath them. */
import { layer } from "@effect/vitest";
import * as Auth from "@thomasfosterau/effect-auth";
import * as PosRpc from "@thomasfosterau/effect-biz/pos/Rpc";
import * as Shift from "@thomasfosterau/effect-biz/pos/Shift";
import * as Shifts from "@thomasfosterau/effect-biz/pos/Shifts";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import * as String from "effect/String";
import { expect } from "vite-plus/test";
import { as, decimal, money, tenant } from "../catalogue/fixtures.ts";
import { signInTo } from "../host.fixtures.ts";
import { callEverything, StandIn } from "../provider.fixtures.ts";
import { clients, host, HostApi } from "./fixtures.ts";

const signIn = (user: string) => signInTo(tenant)(Auth.Entity.ref("User", user));

const everything = Effect.flatMap(clients, (both) =>
  callEverything({ api: HostApi, rpcs: PosRpc.PosRpcs, clients: both }),
);

layer(host, { buildPerTest: true })("point of sale over any provider", (it) => {
  it.effect("asks for the same method on each surface", () =>
    Effect.gen(function* () {
      yield* signIn("ana");
      const { http, rpc } = yield* everything;
      expect(rpc).toMatchInlineSnapshot(`
        {
          "pos.register.archive": "Registers.archive",
          "pos.register.create": "Registers.create",
          "pos.register.get": "Registers.get",
          "pos.register.list": "Registers.find",
          "pos.register.restore": "Registers.restore",
          "pos.register.update": "Registers.update",
          "pos.shift.close": "Shifts.close",
          "pos.shift.get": "Shifts.get",
          "pos.shift.list": "Shifts.find",
          "pos.shift.move-cash": "Shifts.moveCash",
          "pos.shift.movements": "Shifts.movements",
          "pos.shift.open": "Shifts.open",
          "pos.shift.open-drawer": "Shifts.openDrawer",
          "pos.store.archive": "Stores.archive",
          "pos.store.create": "Stores.create",
          "pos.store.get": "Stores.get",
          "pos.store.list": "Stores.find",
          "pos.store.restore": "Stores.restore",
          "pos.store.update": "Stores.update",
          "pos.stored-value-expiry.configure": "StoredValueExpiry.configure",
          "pos.stored-value-expiry.get": "StoredValueExpiry.get",
          "pos.stored-value.add": "StoredValues.add",
          "pos.stored-value.block": "StoredValues.block",
          "pos.stored-value.entries": "StoredValues.entries",
          "pos.stored-value.get": "StoredValues.get",
          "pos.stored-value.give-credit": "StoredValues.giveCredit",
          "pos.stored-value.hold": "StoredValues.hold",
          "pos.stored-value.issue-card": "StoredValues.issueCard",
          "pos.stored-value.list": "StoredValues.find",
          "pos.stored-value.look-up": "StoredValues.lookUp",
          "pos.stored-value.refund": "StoredValues.refund",
          "pos.stored-value.release": "StoredValues.release",
          "pos.stored-value.spend": "StoredValues.spend",
          "pos.stored-value.unblock": "StoredValues.unblock",
        }
      `);
      expect(http).toEqual(rpc);
    }).pipe(as("ana")),
  );

  it.effect("asks for nothing on behalf of those who may not", () =>
    Effect.gen(function* () {
      yield* signIn("lee");
      const { http, rpc } = yield* everything;
      expect(
        Record.filter({ ...http, ...rpc }, (outcome) => !String.startsWith(": Forbidden")(outcome)),
      ).toEqual({});
    }).pipe(as("ana")),
  );

  it.effect("asks for nothing when an amount is below zero, or nothing moved", () =>
    Effect.gen(function* () {
      const shifts = yield* Shifts.Shifts;
      const id = Shift.ShiftId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
      const move = (amount: string) =>
        shifts.moveCash(id, { kind: "paid-out", amount: money(amount), reason: "Milk" });
      const count = (denomination: string, pieces: number) =>
        shifts.close(id, { count: [{ denomination: decimal(denomination), pieces }] });
      const refused = yield* Effect.forEach(
        [move("0"), move("-1"), count("0", 1), count("5", -1), count("5", 0.5)],
        Effect.flip,
        { concurrency: 1 },
      );
      expect(Array.dedupe(Array.map(refused, ({ _tag }) => _tag))).toEqual(["ValidationError"]);
      expect(yield* Ref.get((yield* StandIn).asked)).toEqual([]);
    }).pipe(as("ana")),
  );
});
