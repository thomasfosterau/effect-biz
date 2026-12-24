/**
 * The persistence port for accounts, and its in-memory layer.
 *
 * A repository checks no policy and records no event: a host changes
 * accounts through the module's services.
 *
 * See {@link layerMemory} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Struct from "effect/Struct";
import * as Schema from "effect/Schema";
import * as Audit from "../../Audit.js";
import * as Id from "../../Id.js";
import * as Layer from "effect/Layer";
import * as Str from "effect/String";
import * as Entity from "../../Entity.js";
import { claiming } from "../../internal/claiming.js";
import type { PortOf } from "../../internal/service.js";
import * as Memory from "../../Memory.js";
import * as Account from "../Account.js";

/** The id of an account that is stored here: a UUIDv7, which is one of the ledger's opaque ids. */
export const RowId = Id.make("LedgerAccountId");

/** An account as it is stored: with who changed it and when, which the ledger's own does not say. */
export class Row extends Schema.Class<Row, { readonly brand: unique symbol }>(
  "@effect-biz/ledger/orm/AccountRepository/Row",
)({
  ...Struct.omit(Account.Account.fields, ["isArchived", "revision"]),
  /** Its id. */
  id: RowId,
  /** Who changed it, when, and its version. */
  audit: Audit.AuditFields,
}) {}

/** Accounts as an effect-domain type and aggregate, for the layers that store them. */
export const entity = Entity.make(Account.ENTITY, Row);

/** What a repository of accounts does. */
export type Port = PortOf<typeof entity>;

/** No two accounts of a company have one code. */
const keyOf = ({ companyId, code }: Row): string => `${companyId}/${Str.toLowerCase(code)}`;

/** The persistence port for accounts, scoped to the current tenant. */
export class AccountRepository extends Context.Service<AccountRepository, Port>()(
  "@effect-biz/ledger/orm/AccountRepository/AccountRepository",
) {}

/**
 * An in-memory repository of accounts, for tests and embedded hosts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as AccountRepository from "@thomasfosterau/effect-biz/ledger/orm/AccountRepository";
 * import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
 *
 * const program = Effect.gen(function* () {
 *   const repository = yield* AccountRepository.AccountRepository;
 *   return (yield* repository.find({ eq: { kind: "asset" } })).items.length;
 * });
 *
 * const tenant = Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab");
 * const count = Effect.runSync(
 *   program.pipe(Effect.provide(AccountRepository.layerMemory), Tenancy.withTenant(tenant)),
 * );
 * console.log(count); // 0
 * ```
 */
export const layerMemory: Layer.Layer<AccountRepository> = Layer.effect(
  AccountRepository,
  Effect.gen(function* () {
    const store = yield* Memory.makeStore<Account.AccountId, Row>();
    const repository = Memory.repository(store, entity, { searchable: ["code", "name"] });
    return AccountRepository.of({
      ...repository,
      ...(yield* claiming(Account.ENTITY, keyOf, repository)),
    });
  }),
);
