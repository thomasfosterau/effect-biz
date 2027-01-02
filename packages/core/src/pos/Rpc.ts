/**
 * Stores, registers and shifts over `effect/rpc`: the same commands and
 * queries as over HTTP.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as Api from "../Api.js";
import * as Audit from "../Audit.js";
import * as CashMovement from "./CashMovement.js";
import * as Internal from "./internal/api.js";
import * as Register from "./Register.js";
import * as Shift from "./Shift.js";
import * as EntityRef from "../EntityRef.js";
import * as CardCode from "./CardCode.js";
import * as ExpirySettings from "./ExpirySettings.js";
import * as StoredValue from "./StoredValue.js";
import * as StoredValueEntry from "./StoredValueEntry.js";
import * as Store from "./Store.js";

const error = Api.Errors;

/** The version the caller read, or none to change whatever is stored. */
const version = Schema.optionalKey(Audit.Version);

const store = { id: Store.StoreId };

const register = { id: Register.RegisterId };

const shift = { id: Shift.ShiftId };

const storedValue = { id: StoredValue.StoredValueId };

const held = { ...storedValue, about: EntityRef.EntityRef };

const value = StoredValue.StoredValue;

/** Every command and query of `Stores`, `Registers`, `Shifts`, `StoredValues` and `StoredValueExpiry`. */
export const PosRpcs = RpcGroup.make(
  Rpc.make("store.create", { payload: Store.CreateInput, success: Store.Store, error }),
  Rpc.make("store.get", { payload: store, success: Store.Store, error }),
  Rpc.make("store.list", {
    payload: Internal.ListStores,
    success: Api.page(Store.Store),
    error,
  }),
  Rpc.make("store.update", {
    payload: { ...store, changes: Store.UpdateInput, version },
    success: Store.Store,
    error,
  }),
  Rpc.make("store.archive", { payload: { ...store, version }, success: Store.Store, error }),
  Rpc.make("store.restore", { payload: { ...store, version }, success: Store.Store, error }),
  Rpc.make("register.create", { payload: Register.CreateInput, success: Register.Register, error }),
  Rpc.make("register.get", { payload: register, success: Register.Register, error }),
  Rpc.make("register.list", {
    payload: Internal.ListRegisters,
    success: Api.page(Register.Register),
    error,
  }),
  Rpc.make("register.update", {
    payload: { ...register, changes: Register.UpdateInput, version },
    success: Register.Register,
    error,
  }),
  Rpc.make("register.archive", {
    payload: { ...register, version },
    success: Register.Register,
    error,
  }),
  Rpc.make("register.restore", {
    payload: { ...register, version },
    success: Register.Register,
    error,
  }),
  Rpc.make("shift.open", { payload: Shift.OpenInput, success: Shift.Shift, error }),
  Rpc.make("shift.get", { payload: shift, success: Shift.Shift, error }),
  Rpc.make("shift.list", {
    payload: Internal.ListShifts,
    success: Api.page(Shift.Shift),
    error,
  }),
  Rpc.make("shift.movements", {
    payload: { ...shift, page: Api.PageRequest },
    success: Api.page(CashMovement.CashMovement),
    error,
  }),
  Rpc.make("shift.move-cash", {
    payload: { ...shift, ...CashMovement.MoveInput.fields, version },
    success: Shift.Shift,
    error,
  }),
  Rpc.make("shift.open-drawer", {
    payload: { ...shift, reason: Schema.optionalKey(CashMovement.Reason), version },
    success: Shift.Shift,
    error,
  }),
  Rpc.make("shift.close", {
    payload: { ...shift, ...Shift.CloseInput.fields, version },
    success: Shift.Shift,
    error,
  }),
  Rpc.make("stored-value.issue-card", {
    payload: StoredValue.IssueInput,
    success: StoredValue.IssuedCard,
    error,
  }),
  Rpc.make("stored-value.give-credit", { payload: StoredValue.GiveInput, success: value, error }),
  Rpc.make("stored-value.add", {
    payload: { ...storedValue, ...StoredValue.IssueInput.fields, version },
    success: value,
    error,
  }),
  Rpc.make("stored-value.get", { payload: storedValue, success: value, error }),
  Rpc.make("stored-value.list", {
    payload: Internal.SearchStoredValues,
    success: Api.page(value),
    error,
  }),
  Rpc.make("stored-value.entries", {
    payload: Internal.ListStoredValueEntries,
    success: Api.page(StoredValueEntry.StoredValueEntry),
    error,
  }),
  Rpc.make("stored-value.look-up", {
    payload: { code: CardCode.Given },
    success: value,
    error,
  }),
  Rpc.make("stored-value.hold", {
    payload: { ...storedValue, ...StoredValue.HoldInput.fields },
    success: value,
    error,
  }),
  Rpc.make("stored-value.release", { payload: held, success: value, error }),
  Rpc.make("stored-value.spend", { payload: held, success: value, error }),
  Rpc.make("stored-value.refund", {
    payload: { ...storedValue, ...StoredValue.IssueInput.fields, version },
    success: value,
    error,
  }),
  Rpc.make("stored-value.block", { payload: { ...storedValue, version }, success: value, error }),
  Rpc.make("stored-value.unblock", { payload: { ...storedValue, version }, success: value, error }),
  Rpc.make("stored-value-expiry.get", {
    success: Schema.OptionFromNullOr(ExpirySettings.ExpirySettings),
    error,
  }),
  Rpc.make("stored-value-expiry.configure", {
    payload: ExpirySettings.ConfigureInput,
    success: ExpirySettings.ExpirySettings,
    error,
  }),
)
  .annotateRpcs(Rpc.ParseOptions, Api.requestOptions)
  .prefix("pos.")
  .middleware(Api.RpcContext);

/**
 * The handlers of {@link PosRpcs}.
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import { RpcServer } from "effect/rpc";
 * import * as Api from "@thomasfosterau/effect-biz/Api";
 * import * as PosRpc from "@thomasfosterau/effect-biz/pos/Rpc";
 *
 * // Give it the services, a protocol, and an `Api.RequestContext` of your own
 * // that names the caller's principal.
 * export const Server = RpcServer.layer(PosRpc.PosRpcs).pipe(
 *   Layer.provide(PosRpc.layer),
 *   Layer.provide(Api.layerRpc),
 * );
 *
 * console.log(PosRpc.PosRpcs.requests.has("pos.shift.close")); // true
 * ```
 */
export const layer = PosRpcs.toLayer({
  "pos.store.create": (input) => Internal.withStores((stores) => stores.create(input)),
  "pos.store.get": ({ id }) => Internal.withStores((stores) => stores.get(id)),
  "pos.store.list": Internal.findStores,
  "pos.store.update": ({ id, changes, version: read }) =>
    Internal.withStores((stores) => stores.update(id, changes, read)),
  "pos.store.archive": ({ id, version: read }) =>
    Internal.withStores((stores) => stores.archive(id, read)),
  "pos.store.restore": ({ id, version: read }) =>
    Internal.withStores((stores) => stores.restore(id, read)),
  "pos.register.create": (input) => Internal.withRegisters((registers) => registers.create(input)),
  "pos.register.get": ({ id }) => Internal.withRegisters((registers) => registers.get(id)),
  "pos.register.list": Internal.findRegisters,
  "pos.register.update": ({ id, changes, version: read }) =>
    Internal.withRegisters((registers) => registers.update(id, changes, read)),
  "pos.register.archive": ({ id, version: read }) =>
    Internal.withRegisters((registers) => registers.archive(id, read)),
  "pos.register.restore": ({ id, version: read }) =>
    Internal.withRegisters((registers) => registers.restore(id, read)),
  "pos.shift.open": (input) => Internal.withShifts((shifts) => shifts.open(input)),
  "pos.shift.get": ({ id }) => Internal.withShifts((shifts) => shifts.get(id)),
  "pos.shift.list": Internal.findShifts,
  "pos.shift.movements": ({ id, page }) =>
    Internal.withShifts((shifts) => shifts.movements(id, page)),
  "pos.shift.move-cash": ({ id, version: read, ...input }) =>
    Internal.withShifts((shifts) => shifts.moveCash(id, input, read)),
  "pos.shift.open-drawer": ({ id, reason, version: read }) =>
    Internal.withShifts((shifts) => shifts.openDrawer(id, reason, read)),
  "pos.shift.close": ({ id, version: read, ...input }) =>
    Internal.withShifts((shifts) => shifts.close(id, input, read)),
  "pos.stored-value.issue-card": (input) =>
    Internal.withStoredValues((values) => values.issueCard(input)),
  "pos.stored-value.give-credit": (input) =>
    Internal.withStoredValues((values) => values.giveCredit(input)),
  "pos.stored-value.add": ({ id, version: read, ...input }) =>
    Internal.withStoredValues((values) => values.add(id, input, read)),
  "pos.stored-value.get": ({ id }) => Internal.withStoredValues((values) => values.get(id)),
  "pos.stored-value.list": Internal.findStoredValues,
  "pos.stored-value.entries": Internal.findStoredValueEntries,
  "pos.stored-value.look-up": ({ code }) =>
    Internal.withStoredValues((values) => values.lookUp(code)),
  "pos.stored-value.hold": ({ id, ...input }) =>
    Internal.withStoredValues((values) => values.hold(id, input)),
  "pos.stored-value.release": ({ id, about }) =>
    Internal.withStoredValues((values) => values.release(id, about)),
  "pos.stored-value.spend": ({ id, about }) =>
    Internal.withStoredValues((values) => values.spend(id, about)),
  "pos.stored-value.refund": ({ id, version: read, ...input }) =>
    Internal.withStoredValues((values) => values.refund(id, input, read)),
  "pos.stored-value.block": ({ id, version: read }) =>
    Internal.withStoredValues((values) => values.block(id, read)),
  "pos.stored-value.unblock": ({ id, version: read }) =>
    Internal.withStoredValues((values) => values.unblock(id, read)),
  "pos.stored-value-expiry.get": () => Internal.withExpiry((expiry) => expiry.get),
  "pos.stored-value-expiry.configure": (input) =>
    Internal.withExpiry((expiry) => expiry.configure(input)),
});
