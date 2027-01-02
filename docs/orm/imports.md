# Imports, in your database

`@thomasfosterau/effect-biz-orm/imports/Imports` is a provider of [imports](../imports/README.md): it keeps `ImportJobs`, `ImportMappings` and `ImportReferences` in Postgres, SQLite or Cloudflare D1.

Install `@thomasfosterau/effect-auth` too, an optional peer of the package.

## Example

`Imports.layer` provides them, over the tables that `Imports.module` makes. It needs the host's importers, here of departments, and a `BlobStore` for the files. `bringIn` is the module's own example, which knows nothing of either:

```ts
import { Effect, Layer } from "effect";
import * as Auth from "@thomasfosterau/effect-auth";
import * as Authorization from "@thomasfosterau/effect-biz/Authorization";
import * as BlobStore from "@thomasfosterau/effect-biz/BlobStore";
import * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import * as Extension from "@thomasfosterau/effect-biz/Extension";
import * as DepartmentImporter from "@thomasfosterau/effect-biz/hr/DepartmentImporter";
import * as Id from "@thomasfosterau/effect-biz/Id";
import * as Importer from "@thomasfosterau/effect-biz/imports/Importer";
import * as ImportJobs from "@thomasfosterau/effect-biz/imports/ImportJobs";
import * as Localisation from "@thomasfosterau/effect-biz/Localisation";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Hr from "@thomasfosterau/effect-biz-orm/hr/Hr";
import * as Imports from "@thomasfosterau/effect-biz-orm/imports/Imports";
import * as PartyDirectory from "@thomasfosterau/effect-biz-orm/party/PartyDirectory";
import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
import * as SqlCompanies from "@thomasfosterau/effect-biz-orm/sql/SqlCompanies";
import * as SqlNumberSequences from "@thomasfosterau/effect-biz-orm/sql/SqlNumberSequences";
import * as SqlOutbox from "@thomasfosterau/effect-biz-orm/sql/SqlOutbox";
import * as SqlUnitOfWork from "@thomasfosterau/effect-biz-orm/sql/SqlUnitOfWork";
import * as Testing from "@thomasfosterau/effect-biz-orm/sql/Testing";

const file = `code,name,parent
field,Field sales,sales
sales,Sales,
`;

const bringIn = Effect.gen(function* () {
  const jobs = yield* ImportJobs.ImportJobs;
  const { id } = yield* jobs.start({
    importer: "hr.departments",
    source: "old-payroll",
    fileName: "departments.csv",
    content: file,
  });

  const checked = yield* jobs.check(id); // the dry run
  if (checked.counts.failed > 0) return (yield* jobs.problems(id)).items;

  const { counts } = yield* jobs.commit(id);
  return counts;
});

const layer = Imports.layer.pipe(
  Layer.provide([
    Importer.layer(Effect.all([DepartmentImporter.departments])).pipe(Layer.provide(Hr.layer)),
    BlobStore.layerMemory, // your own bucket or folder instead
  ]),
  Layer.provide(PartyDirectory.layer),
  Layer.provide(SqlNumberSequences.layer.pipe(Layer.provideMerge(SqlCompanies.layer))),
  Layer.provide([
    EventRecorder.layer.pipe(Layer.provide(SqlOutbox.layer())),
    Authorization.layerPermissive, // allows everything: give your own policies instead
    Localisation.layerDefault,
    Extension.layerEmpty,
  ]),
  Layer.provideMerge(SqlUnitOfWork.layer()),
  Layer.provideMerge(Testing.layerSqlite), // your own database instead
  Layer.provideMerge(Id.layer),
);

const program = Effect.gen(function* () {
  yield* Migrator.run([Foundation.module, PartyDirectory.module, Hr.module, Imports.module]);
  return [yield* bringIn, yield* bringIn]; // the second changes nothing
});

Effect.runPromise(
  program.pipe(
    Effect.provide(layer),
    Tenancy.withCompany(Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0123456789ac")),
    Tenancy.withTenant(Tenancy.TenantId.make("0190a6e4-1c2d-7abc-8def-0123456789ab")),
    Authorization.withActor(),
    Auth.System.provide("example"),
  ),
).then(console.log);
// [
//   { created: 2, updated: 0, skipped: 0, failed: 0 },
//   { created: 0, updated: 0, skipped: 2, failed: 0 },
// ]
```

Run the migrations with those of the host's other modules, before anything uses the services ([Migrations](../sql/migrations.md)).

- **The services that the importers call must share the `UnitOfWork`**, as all of this package's do. A row commits with its cross-reference, and a dry run drops what the services stored.
- **A file is under `<tenant id>/<import id>`** in the `BlobStore`, until the import is over.
- **Two calls at once on one import take turns** by its version, so each row is still saved once. A row that keeps conflicting with something else fails with `imports.conflict`, and the next one goes on.
- **A cross-reference keeps a SHA-256 of its row**, to tell whether the next file says anything else. No service returns it.
