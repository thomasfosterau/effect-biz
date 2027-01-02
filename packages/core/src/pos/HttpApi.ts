/**
 * Stores, registers and shifts over JSON:API.
 *
 * It needs the optional peer `@thomasfosterau/effect-jsonapi`; nothing else
 * in the module does.
 *
 * See {@link posHandlers} for an example.
 *
 * @module
 */

import * as Endpoint from "@thomasfosterau/effect-jsonapi/Endpoint";
import * as Filter from "@thomasfosterau/effect-jsonapi/Filter";
import * as Group from "@thomasfosterau/effect-jsonapi/Group";
import * as Handlers from "@thomasfosterau/effect-jsonapi/Handlers";
import * as MediaType from "@thomasfosterau/effect-jsonapi/MediaType";
import * as JsonApiQuery from "@thomasfosterau/effect-jsonapi/Query";
import * as Resource from "@thomasfosterau/effect-jsonapi/Resource";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Api from "../Api.js";
import * as CalendarDate from "../CalendarDate.js";
import * as EntityRef from "../EntityRef.js";
import * as Party from "../party/Party.js";
import * as JsonApi from "../JsonApi.js";
import * as CashMovement from "./CashMovement.js";
import * as Internal from "./internal/api.js";
import * as Register from "./Register.js";
import type * as Registers from "./Registers.js";
import * as Shift from "./Shift.js";
import type * as Shifts from "./Shifts.js";
import * as CardCode from "./CardCode.js";
import * as ExpirySettings from "./ExpirySettings.js";
import * as StoredValue from "./StoredValue.js";
import * as StoredValueEntry from "./StoredValueEntry.js";
import type * as StoredValueExpiry from "./StoredValueExpiry.js";
import type * as StoredValues from "./StoredValues.js";
import * as Store from "./Store.js";
import type * as Stores from "./Stores.js";

const equality = Filter.able(["eq", "in"]);
const range = Filter.able(["gt", "gte", "lt", "lte"]);

const StoreResource = Resource.make("stores", {
  id: Store.StoreId,
  attributes: {
    ...Struct.omit(Store.Store.fields, ["id", "audit"]),
    companyId: Store.Store.fields.companyId.pipe(equality),
    code: Store.Store.fields.code.pipe(equality),
    warehouseId: Store.Store.fields.warehouseId.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const storeOf = (each: Store.Store) => ({
  type: "stores" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const StoreDocument = [
  MediaType.asJsonApi(StoreResource.document().annotate({ identifier: "StoreDocument" }), 200),
] as const;

const storesQuery = JsonApiQuery.schema(StoreResource, {
  filter: true,
  sort: ["code", "name"],
  page: JsonApi.page,
  parameters: { archivedState: JsonApi.listParameters.archivedState },
});

const RegisterResource = Resource.make("registers", {
  id: Register.RegisterId,
  attributes: {
    ...Struct.omit(Register.Register.fields, ["id", "audit"]),
    companyId: Register.Register.fields.companyId.pipe(equality),
    storeId: Register.Register.fields.storeId.pipe(equality),
    code: Register.Register.fields.code.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const registerOf = (each: Register.Register) => ({
  type: "registers" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const RegisterDocument = [
  MediaType.asJsonApi(
    RegisterResource.document().annotate({ identifier: "RegisterDocument" }),
    200,
  ),
] as const;

const registersQuery = JsonApiQuery.schema(RegisterResource, {
  filter: true,
  sort: ["code", "name"],
  page: JsonApi.page,
  parameters: { archivedState: JsonApi.listParameters.archivedState },
});

const ShiftResource = Resource.make("shifts", {
  id: Shift.ShiftId,
  attributes: {
    ...Struct.omit(Shift.Shift.fields, ["id", "audit"]),
    companyId: Shift.Shift.fields.companyId.pipe(equality),
    storeId: Shift.Shift.fields.storeId.pipe(equality),
    registerId: Shift.Shift.fields.registerId.pipe(equality),
    status: Shift.Shift.fields.status.pipe(equality),
    number: Shift.Shift.fields.number.pipe(range),
  },
  meta: JsonApi.Meta,
});

const shiftOf = (each: Shift.Shift) => ({
  type: "shifts" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const ShiftDocument = [
  MediaType.asJsonApi(ShiftResource.document().annotate({ identifier: "ShiftDocument" }), 200),
] as const;

const shiftsQuery = JsonApiQuery.schema(ShiftResource, {
  filter: true,
  sort: ["number"],
  page: JsonApi.page,
});

const CashMovementResource = Resource.make("cash-movements", {
  id: CashMovement.CashMovementId,
  attributes: Struct.omit(CashMovement.CashMovement.fields, ["id", "audit"]),
  meta: JsonApi.Meta,
});

const movementOf = (each: CashMovement.CashMovement) => ({
  type: "cash-movements" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const movementsQuery = JsonApiQuery.schema(CashMovementResource, { page: JsonApi.page });

const StoredValueResource = Resource.make("stored-values", {
  id: StoredValue.StoredValueId,
  attributes: {
    ...Struct.omit(StoredValue.StoredValue.fields, ["id", "audit"]),
    companyId: StoredValue.StoredValue.fields.companyId.pipe(equality),
    kind: StoredValue.StoredValue.fields.kind.pipe(equality),
    currency: StoredValue.StoredValue.fields.currency.pipe(equality),
    isEmpty: StoredValue.StoredValue.fields.isEmpty.pipe(equality),
    isBlocked: StoredValue.StoredValue.fields.isBlocked.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const storedValueOf = (each: StoredValue.StoredValue) => ({
  type: "stored-values" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const StoredValueDocument = [
  MediaType.asJsonApi(
    StoredValueResource.document().annotate({ identifier: "StoredValueDocument" }),
    200,
  ),
] as const;

const storedValuesQuery = JsonApiQuery.schema(StoredValueResource, {
  filter: true,
  page: JsonApi.page,
  parameters: {
    customerId: Schema.optionalKey(Party.PartyId),
    expiresBy: Schema.optionalKey(CalendarDate.CalendarDate),
  },
});

const entryFields = StoredValueEntry.StoredValueEntry.fields;

const StoredValueEntryResource = Resource.make("stored-value-entries", {
  id: StoredValueEntry.StoredValueEntryId,
  attributes: {
    ...Struct.omit(entryFields, ["id", "audit"]),
    companyId: entryFields.companyId.pipe(equality),
    storedValueId: entryFields.storedValueId.pipe(equality),
    kind: entryFields.kind.pipe(equality),
    entityKind: entryFields.entityKind.pipe(equality),
    entityId: entryFields.entityId.pipe(equality),
  },
  meta: JsonApi.Meta,
});

const entryOf = (each: StoredValueEntry.StoredValueEntry) => ({
  type: "stored-value-entries" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const entriesQuery = JsonApiQuery.schema(StoredValueEntryResource, {
  filter: true,
  page: JsonApi.page,
});

/** The company's settings, as a list of one, or of none before it has any. */
const ExpiryResource = Resource.make("stored-value-expiry", {
  id: ExpirySettings.ExpirySettingsId,
  attributes: Struct.omit(ExpirySettings.ExpirySettings.fields, ["id", "audit"]),
  meta: JsonApi.Meta,
});

const expiryOf = (each: ExpirySettings.ExpirySettings) => ({
  type: "stored-value-expiry" as const,
  id: each.id,
  attributes: Struct.omit(each, ["id", "audit"]),
  meta: JsonApi.metaOf(each),
});

const ExpiryDocument = [
  MediaType.asJsonApi(
    ExpiryResource.document().annotate({ identifier: "StoredValueExpiryDocument" }),
    200,
  ),
] as const;

/** The payload that updates a resource, with the version it was read at. */
const updatePayload = <const Type extends string, Id extends Schema.Top, Input extends Schema.Top>(
  type: Type,
  id: Id,
  attributes: Input,
) =>
  Schema.Struct({
    data: Schema.Struct({
      type: Schema.Literal(type),
      id,
      attributes,
      meta: JsonApi.VersionPayload.fields.meta,
    }),
  });

const { version } = JsonApi.VersionPayload.fields.meta.fields;

/** What a command is refused with. */
const ruleErrors = [
  JsonApi.NotFound,
  JsonApi.ValidationError,
  JsonApi.ConcurrencyConflict,
  JsonApi.InvalidTransition,
  JsonApi.BusinessRuleViolation,
] as const;

/** What one that gives something a code is refused with. */
const codeErrors = [...ruleErrors, JsonApi.AlreadyExists] as const;

const shiftAction = <const Name extends string, Input extends Schema.Struct.Fields>(
  name: Name,
  input: Input,
) =>
  Endpoint.action(ShiftResource, `shift.${name}`, {
    path: `/shifts/:id/${name}`,
    payload: JsonApi.actionPayload({ ...input, version }),
    success: ShiftDocument,
    error: ruleErrors,
  });

const storedValueAction = <const Name extends string, Input extends Schema.Struct.Fields>(
  name: Name,
  input: Input,
) =>
  Endpoint.action(StoredValueResource, `stored-value.${name}`, {
    path: `/stored-values/:id/${name}`,
    payload: JsonApi.actionPayload(input),
    success: StoredValueDocument,
    error: ruleErrors,
  });

const held = { about: EntityRef.EntityRef };

/**
 * Every command and query of `Stores`, `Registers`, `Shifts`, `StoredValues`
 * and `StoredValueExpiry`. A gift card's code is only ever in a body, never
 * in a URL. `stored-value.issue-card` takes no idempotency key, as what
 * answers a key again would have to keep the code.
 */
export const PosGroup = Group.make("pos")
  .add(
    Endpoint.create(StoreResource, {
      identifier: "store.create",
      payload: JsonApi.createPayload("stores", Store.CreateInput),
      idempotency: true,
      error: codeErrors,
    }),
    Endpoint.get(StoreResource, { identifier: "store.get", error: JsonApi.NotFound }),
    Endpoint.list(StoreResource, {
      identifier: "store.list",
      query: storesQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(StoreResource, {
      identifier: "store.update",
      payload: updatePayload("stores", Store.StoreId, Store.UpdateInput),
      error: codeErrors,
    }),
    Endpoint.action(StoreResource, "store.archive", {
      path: "/stores/:id/archive",
      payload: JsonApi.VersionPayload,
      success: StoreDocument,
      error: ruleErrors,
    }),
    Endpoint.action(StoreResource, "store.restore", {
      path: "/stores/:id/restore",
      payload: JsonApi.VersionPayload,
      success: StoreDocument,
      error: ruleErrors,
    }),
    Endpoint.create(RegisterResource, {
      identifier: "register.create",
      payload: JsonApi.createPayload("registers", Register.CreateInput),
      idempotency: true,
      error: codeErrors,
    }),
    Endpoint.get(RegisterResource, { identifier: "register.get", error: JsonApi.NotFound }),
    Endpoint.list(RegisterResource, {
      identifier: "register.list",
      query: registersQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.update(RegisterResource, {
      identifier: "register.update",
      payload: updatePayload("registers", Register.RegisterId, Register.UpdateInput),
      error: codeErrors,
    }),
    Endpoint.action(RegisterResource, "register.archive", {
      path: "/registers/:id/archive",
      payload: JsonApi.VersionPayload,
      success: RegisterDocument,
      error: ruleErrors,
    }),
    Endpoint.action(RegisterResource, "register.restore", {
      path: "/registers/:id/restore",
      payload: JsonApi.VersionPayload,
      success: RegisterDocument,
      error: ruleErrors,
    }),
    Endpoint.create(ShiftResource, {
      identifier: "shift.open",
      payload: JsonApi.createPayload("shifts", Shift.OpenInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.get(ShiftResource, { identifier: "shift.get", error: JsonApi.NotFound }),
    Endpoint.list(ShiftResource, {
      identifier: "shift.list",
      query: shiftsQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.list(CashMovementResource, {
      identifier: "shift.movements",
      path: "/shifts/:id/cash-movements",
      params: { id: Shift.ShiftId },
      query: movementsQuery,
      error: [JsonApi.NotFound, JsonApi.InvalidQuery],
    }),
    shiftAction("move-cash", CashMovement.MoveInput.fields),
    shiftAction("open-drawer", { reason: Schema.optionalKey(CashMovement.Reason) }),
    shiftAction("close", Shift.CloseInput.fields),
    Endpoint.collectionAction(StoredValueResource, "stored-value.issue-card", {
      path: "/stored-values/issue-card",
      payload: JsonApi.actionPayload(StoredValue.IssueInput.fields),
      success: JsonApi.actionPayload(StoredValue.IssuedCard.fields),
      error: ruleErrors,
    }),
    Endpoint.collectionAction(StoredValueResource, "stored-value.look-up", {
      path: "/stored-values/look-up",
      payload: JsonApi.actionPayload({ code: CardCode.Given }),
      success: StoredValueDocument,
      error: ruleErrors,
    }),
    Endpoint.create(StoredValueResource, {
      identifier: "stored-value.give-credit",
      payload: JsonApi.createPayload("stored-values", StoredValue.GiveInput),
      idempotency: true,
      error: ruleErrors,
    }),
    Endpoint.get(StoredValueResource, {
      identifier: "stored-value.get",
      error: JsonApi.NotFound,
    }),
    Endpoint.list(StoredValueResource, {
      identifier: "stored-value.list",
      query: storedValuesQuery,
      error: JsonApi.InvalidQuery,
    }),
    Endpoint.list(StoredValueEntryResource, {
      identifier: "stored-value.entries",
      query: entriesQuery,
      error: JsonApi.InvalidQuery,
    }),
    storedValueAction("add", { ...StoredValue.IssueInput.fields, version }),
    storedValueAction("hold", StoredValue.HoldInput.fields),
    storedValueAction("release", held),
    storedValueAction("spend", held),
    storedValueAction("refund", { ...StoredValue.IssueInput.fields, version }),
    storedValueAction("block", { version }),
    storedValueAction("unblock", { version }),
    Endpoint.list(ExpiryResource, { identifier: "stored-value-expiry.get" }),
    Endpoint.collectionAction(ExpiryResource, "stored-value-expiry.configure", {
      method: "PATCH",
      path: "/stored-value-expiry",
      payload: JsonApi.actionPayload(ExpirySettings.ConfigureInput.fields),
      success: ExpiryDocument,
      error: [
        JsonApi.ValidationError,
        JsonApi.ConcurrencyConflict,
        JsonApi.NotFound,
        JsonApi.InvalidTransition,
      ],
    }),
  )
  .annotate(HttpApi.PayloadParseOptions, Api.requestOptions)
  .middleware(JsonApi.HttpContext);

const storeDocument = Effect.map((each: Store.Store) => Handlers.data(storeOf(each)));

const registerDocument = Effect.map((each: Register.Register) => Handlers.data(registerOf(each)));

const shiftDocument = Effect.map((each: Shift.Shift) => Handlers.data(shiftOf(each)));

const storedValueDocument = Effect.map((each: StoredValue.StoredValue) =>
  Handlers.data(storedValueOf(each)),
);

/**
 * The handlers of {@link PosGroup}, for the host to implement the group with
 * in its own API.
 *
 * @example
 * ```ts
 * import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api";
 * import * as PosHttpApi from "@thomasfosterau/effect-biz/pos/HttpApi";
 *
 * const HostApi = HttpApi.make("host").add(PosHttpApi.PosGroup);
 *
 * // Give them the services with `HttpRouter.provideRequest`, and `JsonApi.layer`
 * // and an `Api.RequestContext` of your own that names the caller's principal.
 * export const PosLive = HttpApiBuilder.group(HostApi, "pos", (handlers) =>
 *   handlers.handleAll(PosHttpApi.posHandlers),
 * );
 *
 * const { paths } = OpenApi.fromApi(HostApi);
 * console.log(paths["/shifts/{id}/close"]?.post?.operationId); // "pos.shift.close"
 * ```
 */
export const posHandlers: JsonApi.HandlersOf<
  typeof PosGroup,
  | Registers.Registers
  | Shifts.Shifts
  | StoredValueExpiry.StoredValueExpiry
  | StoredValues.StoredValues
  | Stores.Stores
  | Api.CallerServices
> = {
  "store.create": ({ payload }) =>
    Internal.withStores((stores) => stores.create(payload.data.attributes)).pipe(storeDocument),
  "store.get": ({ params }) =>
    Internal.withStores((stores) => stores.get(params.id)).pipe(storeDocument),
  "store.list": ({ query }) =>
    Effect.gen(function* () {
      const page = yield* Internal.findStores(
        yield* JsonApi.toListRequest(Internal.ListStores, query),
      );

      return JsonApi.collectionOf(
        page,
        storeOf,
        "/stores",
        JsonApiQuery.canonicalPairs(storesQuery)(query),
      );
    }),
  "store.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withStores((stores) => stores.update(params.id, data.attributes, data.meta.version)),
    ).pipe(storeDocument),
  "store.archive": ({ params, payload: { meta } }) =>
    Internal.withStores((stores) => stores.archive(params.id, meta.version)).pipe(storeDocument),
  "store.restore": ({ params, payload: { meta } }) =>
    Internal.withStores((stores) => stores.restore(params.id, meta.version)).pipe(storeDocument),
  "register.create": ({ payload }) =>
    Internal.withRegisters((registers) => registers.create(payload.data.attributes)).pipe(
      registerDocument,
    ),
  "register.get": ({ params }) =>
    Internal.withRegisters((registers) => registers.get(params.id)).pipe(registerDocument),
  "register.list": ({ query }) =>
    Effect.gen(function* () {
      const page = yield* Internal.findRegisters(
        yield* JsonApi.toListRequest(Internal.ListRegisters, query),
      );

      return JsonApi.collectionOf(
        page,
        registerOf,
        "/registers",
        JsonApiQuery.canonicalPairs(registersQuery)(query),
      );
    }),
  "register.update": ({ params, payload: { data } }) =>
    JsonApi.updateOf(
      params,
      data,
      Internal.withRegisters((registers) =>
        registers.update(params.id, data.attributes, data.meta.version),
      ),
    ).pipe(registerDocument),
  "register.archive": ({ params, payload: { meta } }) =>
    Internal.withRegisters((registers) => registers.archive(params.id, meta.version)).pipe(
      registerDocument,
    ),
  "register.restore": ({ params, payload: { meta } }) =>
    Internal.withRegisters((registers) => registers.restore(params.id, meta.version)).pipe(
      registerDocument,
    ),
  "shift.open": ({ payload }) =>
    Internal.withShifts((shifts) => shifts.open(payload.data.attributes)).pipe(shiftDocument),
  "shift.get": ({ params }) =>
    Internal.withShifts((shifts) => shifts.get(params.id)).pipe(shiftDocument),
  "shift.list": ({ query }) =>
    Effect.gen(function* () {
      const page = yield* Internal.findShifts(
        yield* JsonApi.toListRequest(Internal.ListShifts, query),
      );

      return JsonApi.collectionOf(
        page,
        shiftOf,
        "/shifts",
        JsonApiQuery.canonicalPairs(shiftsQuery)(query),
      );
    }),
  "shift.movements": ({ params, query }) =>
    Effect.map(
      Internal.withShifts((shifts) => shifts.movements(params.id, JsonApi.pageRequestOf(query))),
      (page) =>
        JsonApi.collectionOf(
          page,
          movementOf,
          `/shifts/${params.id}/cash-movements`,
          JsonApiQuery.canonicalPairs(movementsQuery)(query),
        ),
    ),
  "shift.move-cash": ({
    params,
    payload: {
      meta: { version: read, ...input },
    },
  }) =>
    Internal.withShifts((shifts) => shifts.moveCash(params.id, input, read)).pipe(shiftDocument),
  "shift.open-drawer": ({ params, payload: { meta } }) =>
    Internal.withShifts((shifts) => shifts.openDrawer(params.id, meta.reason, meta.version)).pipe(
      shiftDocument,
    ),
  "shift.close": ({
    params,
    payload: {
      meta: { version: read, ...input },
    },
  }) => Internal.withShifts((shifts) => shifts.close(params.id, input, read)).pipe(shiftDocument),
  "stored-value.issue-card": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withStoredValues((values) => values.issueCard(meta)),
      (issued) => ({ meta: issued }),
    ),
  "stored-value.look-up": ({ payload: { meta } }) =>
    Internal.withStoredValues((values) => values.lookUp(meta.code)).pipe(storedValueDocument),
  "stored-value.give-credit": ({ payload }) =>
    Internal.withStoredValues((values) => values.giveCredit(payload.data.attributes)).pipe(
      storedValueDocument,
    ),
  "stored-value.get": ({ params }) =>
    Internal.withStoredValues((values) => values.get(params.id)).pipe(storedValueDocument),
  "stored-value.list": ({ query }) =>
    Effect.gen(function* () {
      const { customerId, expiresBy } = query;
      const request = yield* JsonApi.toListRequest(Internal.ListStoredValues, query);
      const page = yield* Internal.findStoredValues({
        ...request,
        holding: {
          ...(customerId !== undefined && { customerIds: [customerId] }),
          ...(expiresBy !== undefined && { expiresBy }),
        },
      });

      return JsonApi.collectionOf(
        page,
        storedValueOf,
        "/stored-values",
        JsonApiQuery.canonicalPairs(storedValuesQuery)(query),
      );
    }),
  "stored-value.entries": ({ query }) =>
    Effect.gen(function* () {
      const page = yield* Internal.findStoredValueEntries(
        yield* JsonApi.toListRequest(Internal.ListStoredValueEntries, query),
      );

      return JsonApi.collectionOf(
        page,
        entryOf,
        "/stored-value-entries",
        JsonApiQuery.canonicalPairs(entriesQuery)(query),
      );
    }),
  "stored-value.add": ({
    params,
    payload: {
      meta: { version: read, ...input },
    },
  }) =>
    Internal.withStoredValues((values) => values.add(params.id, input, read)).pipe(
      storedValueDocument,
    ),
  "stored-value.hold": ({ params, payload: { meta } }) =>
    Internal.withStoredValues((values) => values.hold(params.id, meta)).pipe(storedValueDocument),
  "stored-value.release": ({ params, payload: { meta } }) =>
    Internal.withStoredValues((values) => values.release(params.id, meta.about)).pipe(
      storedValueDocument,
    ),
  "stored-value.spend": ({ params, payload: { meta } }) =>
    Internal.withStoredValues((values) => values.spend(params.id, meta.about)).pipe(
      storedValueDocument,
    ),
  "stored-value.refund": ({
    params,
    payload: {
      meta: { version: read, ...input },
    },
  }) =>
    Internal.withStoredValues((values) => values.refund(params.id, input, read)).pipe(
      storedValueDocument,
    ),
  "stored-value.block": ({ params, payload: { meta } }) =>
    Internal.withStoredValues((values) => values.block(params.id, meta.version)).pipe(
      storedValueDocument,
    ),
  "stored-value.unblock": ({ params, payload: { meta } }) =>
    Internal.withStoredValues((values) => values.unblock(params.id, meta.version)).pipe(
      storedValueDocument,
    ),
  "stored-value-expiry.get": () =>
    Internal.withExpiry((expiry) => expiry.get).pipe(
      Effect.map((settings) => Handlers.collection(Array.map(Option.toArray(settings), expiryOf))),
    ),
  "stored-value-expiry.configure": ({ payload: { meta } }) =>
    Effect.map(
      Internal.withExpiry((expiry) => expiry.configure(meta)),
      (settings) => Handlers.data(expiryOf(settings)),
    ),
};
