/** The repositories of pos: they check no policy or rule and record no event. */

import * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as CashMovement from "@thomasfosterau/effect-biz/pos/CashMovement";
import * as Register from "@thomasfosterau/effect-biz/pos/Register";
import * as Shift from "@thomasfosterau/effect-biz/pos/Shift";
import * as Store from "@thomasfosterau/effect-biz/pos/Store";
import type * as CalendarDate from "@thomasfosterau/effect-biz/CalendarDate";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import * as ExpirySettings from "@thomasfosterau/effect-biz/pos/ExpirySettings";
import * as StoredValue from "@thomasfosterau/effect-biz/pos/StoredValue";
import * as StoredValueEntry from "@thomasfosterau/effect-biz/pos/StoredValueEntry";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Client from "@thomasfosterau/effect-orm/Client";
import * as Database from "@thomasfosterau/effect-orm/Database";
import { and, eq } from "@thomasfosterau/effect-orm/Expr";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import { conditions, when } from "../../sql/internal/conditions.js";
import * as SqlUnitOfWork from "../../sql/SqlUnitOfWork.js";
import * as Statements from "../../Statements.js";
import * as Repository from "../../Repository.js";
import * as Internal from "./tables.js";

/** What the module itself also asks of gift cards and store credit. */
interface StoredValuesQuery extends StoredValue.StoredValueQuery {
  /** Their last day is before this one. */
  readonly expiredOn?: CalendarDate.CalendarDate;
}

const makeValues = Effect.fnUntraced(function* () {
  const { storedValues: table, codes, entries: entryTable, settings } = yield* Internal.tables;
  const db = yield* Effect.orDie(Client.make(Database.make("pos_card_codes", { codes })));
  const committer = yield* SqlUnitOfWork.Committer;
  const client = yield* SqlClient.SqlClient;
  const { sql, among } = yield* conditions;
  const values = yield* Repository.make({
    table,
    entity: Entity.make(StoredValue.ENTITY, StoredValue.StoredValue),
    filterable: {
      companyId: "id",
      kind: "text",
      currency: "text",
      isEmpty: "boolean",
      isBlocked: "boolean",
    },
  });
  const entries = yield* Repository.make({
    table: entryTable,
    entity: Entity.make(StoredValueEntry.ENTITY, StoredValueEntry.StoredValueEntry),
    filterable: {
      companyId: "id",
      storedValueId: "id",
      kind: "text",
      entityKind: "text",
      entityId: "text",
    },
  });
  const expirySettings = yield* Repository.make({
    table: settings,
    entity: Entity.make(ExpirySettings.ENTITY, ExpirySettings.ExpirySettings),
    filterable: { companyId: "id" },
  });
  const expiresOn = sql(table.expiresOn.name);

  return {
    storedValues: {
      ...values,
      find: (
        { customerIds, expiresBy, expiredOn, ...query }: StoredValuesQuery,
        request: Page.Request = {},
      ) =>
        values.findWhere(query, request, [
          ...when(Option.fromUndefinedOr(customerIds), (ids) => among(table.customerId.name, ids)),
          ...(expiresBy === undefined ? [] : [sql`${expiresOn} <= ${expiresBy}`]),
          ...(expiredOn === undefined ? [] : [sql`${expiresOn} < ${expiredOn}`]),
        ]),
      /** Keeps the digest of a new card's code, which never changes. */
      keepCode: (storedValueId: StoredValue.StoredValueId, digest: string) =>
        Effect.gen(function* () {
          const tenantId = yield* Tenancy.currentTenant;
          const insert = yield* Statements.statement(
            db.insert(codes).values({ tenantId, storedValueId, digest }),
          );
          yield* SqlUnitOfWork.stage(committer, SqlUnitOfWork.unguarded(insert));
        }).pipe(Effect.provideService(SqlClient.SqlClient, client)),
      /** The card whose code has a digest. */
      withCode: (digest: string) =>
        Effect.gen(function* () {
          const tenantId = yield* Tenancy.currentTenant;
          const rows = yield* Statements.read(
            db
              .select({ storedValueId: codes.storedValueId })
              .from(codes)
              .where(and(eq(codes.tenantId, tenantId), eq(codes.digest, digest))),
          );

          return Option.map(Array.head(rows), ({ storedValueId }) => storedValueId);
        }),
    },
    entries,
    expirySettings: {
      ...expirySettings,
      /** A company's, if it has set any. */
      of: (companyId: Tenancy.CompanyId) =>
        expirySettings.find({ eq: { companyId } }, { limit: 1 }).pipe(
          Effect.map(({ items }) => Array.head(items)),
          Effect.catchTag("ValidationError", Effect.die),
        ),
    },
  };
});

const make = Effect.fnUntraced(function* () {
  const tables = yield* Internal.tables;
  const stores = yield* Repository.make({
    table: tables.stores,
    entity: Entity.make(Store.ENTITY, Store.Store),
    filterable: { companyId: "id", code: "text", name: "text", warehouseId: "id" },
    searchable: ["code", "name"],
  });
  const registers = yield* Repository.make({
    table: tables.registers,
    entity: Entity.make(Register.ENTITY, Register.Register),
    filterable: { companyId: "id", storeId: "id", code: "text", name: "text" },
    searchable: ["code", "name"],
  });
  const shifts = yield* Repository.make({
    table: tables.shifts,
    entity: Entity.make(Shift.ENTITY, Shift.Shift),
    filterable: {
      companyId: "id",
      storeId: "id",
      registerId: "id",
      status: "text",
      number: "number",
    },
  });
  const movements = yield* Repository.make({
    table: tables.movements,
    entity: Entity.make(CashMovement.ENTITY, CashMovement.CashMovement),
    filterable: { shiftId: "id" },
  });

  return { stores, registers, shifts, movements, ...(yield* makeValues()) };
});

/** The repositories of pos over the host's database, by what they keep. */
export class PosStores extends Context.Service<
  PosStores,
  Effect.Success<ReturnType<typeof make>>
>()("@effect-biz/orm/pos/internal/repositories/PosStores") {
  /** All of them, made once for whatever shares this layer. */
  static readonly layer = Layer.effect(PosStores, make());

  /** Gives them to an effect that is not a layer. */
  static readonly provide = Effect.provideServiceEffect(PosStores, make());
}
