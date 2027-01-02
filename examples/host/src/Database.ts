/**
 * The database every module shares: SQLite unless `DATABASE_URL` names a
 * Postgres. Its tables are created before anything reads them.
 */
import * as PgClient from "@effect/sql-pg/PgClient";
import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import * as Catalogue from "@thomasfosterau/effect-biz-orm/catalogue/Catalogue";
import * as Crm from "@thomasfosterau/effect-biz-orm/crm/Crm";
import * as ExchangeRates from "@thomasfosterau/effect-biz-orm/exchange-rates/ExchangeRates";
import * as Assets from "@thomasfosterau/effect-biz-orm/assets/Assets";
import * as Configurator from "@thomasfosterau/effect-biz-orm/configurator/Configurator";
import * as Dimensions from "@thomasfosterau/effect-biz-orm/dimensions/Dimensions";
import * as Imports from "@thomasfosterau/effect-biz-orm/imports/Imports";
import * as Hr from "@thomasfosterau/effect-biz-orm/hr/Hr";
import * as Inventory from "@thomasfosterau/effect-biz-orm/inventory/Inventory";
import * as StockReports from "@thomasfosterau/effect-biz-orm/inventory/StockReports";
import * as Invoicing from "@thomasfosterau/effect-biz-orm/invoicing/Invoicing";
import * as Bills from "@thomasfosterau/effect-biz-orm/bills/Bills";
import * as Payables from "@thomasfosterau/effect-biz-orm/payables/Payables";
import * as Receivables from "@thomasfosterau/effect-biz-orm/receivables/Receivables";
import * as AccountMappings from "@thomasfosterau/effect-biz-orm/ledger/AccountMappings";
import * as Ledger from "@thomasfosterau/effect-biz-orm/ledger/Ledger";
import * as Manufacturing from "@thomasfosterau/effect-biz-orm/manufacturing/Manufacturing";
import * as Planning from "@thomasfosterau/effect-biz-orm/manufacturing/Planning";
import * as Payroll from "@thomasfosterau/effect-biz-orm/payroll/Payroll";
import * as PaymentTerms from "@thomasfosterau/effect-biz-orm/payment-terms/PaymentTerms";
import * as Tax from "@thomasfosterau/effect-biz-orm/tax/Tax";
import * as PartyDirectory from "@thomasfosterau/effect-biz-orm/party/PartyDirectory";
import * as Purchasing from "@thomasfosterau/effect-biz-orm/purchasing/Purchasing";
import * as TicketReports from "@thomasfosterau/effect-biz-orm/service/TicketReports";
import * as Service from "@thomasfosterau/effect-biz-orm/service/Service";
import * as Sales from "@thomasfosterau/effect-biz-orm/sales/Sales";
import * as SalesReports from "@thomasfosterau/effect-biz-orm/sales/SalesReports";
import * as Webhooks from "@thomasfosterau/effect-biz-orm/webhooks/Webhooks";
import * as Workflow from "@thomasfosterau/effect-biz-orm/workflow/Workflow";
import * as SecretStore from "@thomasfosterau/effect-biz-orm/SecretStore";
import * as Dialect from "@thomasfosterau/effect-biz-orm/sql/Dialect";
import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as PlatformError from "effect/PlatformError";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

/** SQLite in `DATABASE_FILE`, or in a temporary file that goes when the host stops. */
const sqlite = Layer.unwrap(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const file = yield* Config.option(Config.String("DATABASE_FILE"));
    const filename = yield* Option.match(file, {
      onNone: () =>
        Effect.map(
          fs.makeTempDirectoryScoped({ prefix: "effect-biz-host-" }),
          (directory) => `${directory}/host.sqlite`,
        ),
      onSome: Effect.succeed,
    });

    return SqliteClient.layer({ filename });
  }),
);

type Client = Layer.Layer<
  SqlClient.SqlClient,
  Config.ConfigError | PlatformError.PlatformError | SqlError.SqlError,
  FileSystem.FileSystem
>;

const client = Layer.unwrap(
  Effect.map(Config.option(Config.Redacted("DATABASE_URL")), (url) =>
    Option.match(url, {
      onNone: (): Client => sqlite,
      onSome: (given): Client => PgClient.layer({ url: given }),
    }),
  ),
);

/** The database the environment names. */
export const layer = Dialect.layer.pipe(Layer.provideMerge(client));

/** The tables of each module the host uses. Order is no matter: each names those it needs. */
const modules = [
  Foundation.module,
  SecretStore.module,
  PartyDirectory.module,
  Catalogue.module,
  Crm.module,
  Service.module,
  Workflow.module,
  Sales.module,
  SalesReports.module,
  Purchasing.module,
  Inventory.module,
  StockReports.module,
  TicketReports.module,
  Ledger.module,
  AccountMappings.module,
  ExchangeRates.module,
  PaymentTerms.module,
  Tax.module,
  Invoicing.module,
  Bills.module,
  Manufacturing.module,
  Planning.module,
  Assets.module,
  Configurator.module,
  Payables.module,
  Hr.module,
  Payroll.module,
  Dimensions.module,
  Imports.module,
  Receivables.module,
  Webhooks.module,
];

/** Creates or updates the tables. What is built on this layer finds them there. */
export const layerMigrated = Layer.effectDiscard(Migrator.run(modules)).pipe(
  Layer.provideMerge(SqlUnitOfWork.layer()),
);
