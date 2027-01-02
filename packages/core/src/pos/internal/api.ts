/**
 * What the HTTP and RPC surfaces share: the requests of the lists, and each
 * call of a service as the caller.
 *
 * @internal
 */

import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Api from "../../Api.js";
import * as Authorization from "../../Authorization.js";
import type * as BizError from "../../BizError.js";
import * as CalendarDate from "../../CalendarDate.js";
import * as Party from "../../party/Party.js";
import * as Register from "../Register.js";
import * as Registers from "../Registers.js";
import * as Shift from "../Shift.js";
import * as Shifts from "../Shifts.js";
import * as Store from "../Store.js";
import * as StoredValue from "../StoredValue.js";
import * as StoredValueEntry from "../StoredValueEntry.js";
import * as StoredValueExpiry from "../StoredValueExpiry.js";
import * as StoredValues from "../StoredValues.js";
import * as Stores from "../Stores.js";

/** What a list of stores may be filtered and sorted by. */
export const ListStores = Api.listRequest({
  filter: Struct.pick(Store.Store.fields, ["companyId", "code", "warehouseId"]),
  range: {},
  sort: ["code", "name"],
});

/** What a list of registers may be filtered and sorted by. */
export const ListRegisters = Api.listRequest({
  filter: Struct.pick(Register.Register.fields, ["companyId", "storeId", "code"]),
  range: {},
  sort: ["code", "name"],
});

/** What a list of shifts may be filtered and sorted by. */
export const ListShifts = Api.listRequest({
  filter: Struct.pick(Shift.Shift.fields, ["companyId", "storeId", "registerId", "status"]),
  range: Struct.pick(Shift.Shift.fields, ["number"]),
  sort: ["number"],
});

/** What a list of gift cards and store credit may be filtered by, but for what some have none of. */
export const ListStoredValues = Api.listRequest({
  filter: Struct.pick(StoredValue.StoredValue.fields, [
    "companyId",
    "kind",
    "currency",
    "isEmpty",
    "isBlocked",
  ]),
  range: {},
  sort: [],
});

/** A list of gift cards and store credit, with every condition a caller can write down. */
export const SearchStoredValues = Schema.Struct({
  ...ListStoredValues.fields,
  holding: Schema.optionalKey(
    Schema.Struct({
      customerIds: Schema.optionalKey(Schema.Array(Party.PartyId)),
      expiresBy: Schema.optionalKey(CalendarDate.CalendarDate),
    }),
  ),
});

/** A list of gift cards and store credit, as asked for. */
export type SearchStoredValues = typeof SearchStoredValues.Type;

/** What a list of their entries may be filtered by. */
export const ListStoredValueEntries = Api.listRequest({
  filter: {
    ...Struct.pick(StoredValueEntry.StoredValueEntry.fields, [
      "companyId",
      "storedValueId",
      "kind",
      "entityKind",
      "entityId",
    ]),
  },
  range: {},
  sort: [],
});

/** Runs a call of the store service as the caller. */
export const withStores = <A, E extends BizError.BizError, R>(
  call: (stores: Stores.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Stores.Stores.use(call));

/** Runs a call of the register service as the caller. */
export const withRegisters = <A, E extends BizError.BizError, R>(
  call: (registers: Registers.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Registers.Registers.use(call));

/** Runs a call of the shift service as the caller. */
export const withShifts = <A, E extends BizError.BizError, R>(
  call: (shifts: Shifts.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(Shifts.Shifts.use(call));

/** Runs a list of stores. */
export const findStores = ({ query, page }: typeof ListStores.Type) =>
  withStores((stores) => stores.find(query, page));

/** Runs a list of registers. */
export const findRegisters = ({ query, page }: typeof ListRegisters.Type) =>
  withRegisters((registers) => registers.find(query, page));

/** Runs a list of shifts. */
export const findShifts = ({ query, page }: typeof ListShifts.Type) =>
  withShifts((shifts) => shifts.find(query, page));

/** Runs a call of the service of gift cards and store credit as the caller. */
export const withStoredValues = <A, E extends BizError.BizError, R>(
  call: (values: StoredValues.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(StoredValues.StoredValues.use(call));

/** Runs a call of the service of how long they last as the caller. */
export const withExpiry = <A, E extends BizError.BizError, R>(
  call: (expiry: StoredValueExpiry.Service) => Effect.Effect<A, E, R>,
) => Authorization.withCallerPrincipal(StoredValueExpiry.StoredValueExpiry.use(call));

/** Runs a list of gift cards and store credit. */
export const findStoredValues = ({ query, page, holding }: SearchStoredValues) =>
  withStoredValues((values) => values.find({ ...query, ...holding }, page));

/** Runs a list of their entries. */
export const findStoredValueEntries = ({ query, page }: typeof ListStoredValueEntries.Type) =>
  withStoredValues((values) => values.entries(query, page));
