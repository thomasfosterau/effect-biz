import * as Auth from "@thomasfosterau/effect-auth";
import * as Asset from "@thomasfosterau/effect-biz/assets/Asset";
import * as AssetRegister from "@thomasfosterau/effect-biz/assets/Assets";
import * as Attachments from "@thomasfosterau/effect-biz/Attachments";
import * as BlobStore from "@thomasfosterau/effect-biz/BlobStore";
import * as Departments from "@thomasfosterau/effect-biz/hr/Departments";
import * as Employee from "@thomasfosterau/effect-biz/hr/Employee";
import * as Employees from "@thomasfosterau/effect-biz/hr/Employees";
import type * as Placement from "@thomasfosterau/effect-biz/assets/Placement";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Acquisitions from "../../src/assets/Acquisitions.ts";
import * as Assets from "../../src/assets/Assets.ts";
import * as Hr from "../../src/hr/Hr.ts";
import * as LookUp from "../../src/LookUp.ts";
import * as SqlAttachments from "../../src/sql/SqlAttachments.ts";
import type { Database } from "../databases.ts";
import { booksOver } from "../inventory/books.fixtures.ts";
import { numbered, servicesOver } from "../inventory/fixtures.ts";
import { storesIn } from "../inventory/sql.ts";
import { inCompanyWith } from "../sales/fixtures.ts";

/** Lee keeps the register, and may look at nothing of hr's or inventory's. */
const lee = Auth.Policy.permit({
  id: "lee-keeps-assets",
  principal: Auth.Policy.eq(Auth.Entity.ref("User", "lee")),
  resource: Auth.Policy.isType(Asset.ENTITY),
});

/** Assets with hr and inventory beneath them, kept in a database. */
export const servicesOn = <E>(
  database: Layer.Layer<Database, E>,
  lookUps: ReadonlyArray<LookUp.LookUp> = [Assets.lookUp],
) =>
  Layer.merge(Assets.layer, Assets.layerFiles).pipe(
    Layer.provideMerge(
      Attachments.layer({ maxBytes: 8 }).pipe(
        Layer.provide([SqlAttachments.layer, BlobStore.layerMemory]),
      ),
    ),
    Layer.provideMerge(Hr.layer),
    Layer.provideMerge(
      servicesOver(
        storesIn(database, [Hr.module, Assets.module]),
        undefined,
        [AssetRegister.actions, Employees.actions, Departments.actions],
        [...LookUp.policies([Hr.lookUp, ...lookUps]), lee],
      ),
    ),
  );

/** Assets made of stock, with hr, inventory and a ledger beneath them. */
export const acquiringOn = <E>(database: Layer.Layer<Database, E>) =>
  Layer.merge(Assets.layer, Acquisitions.layer).pipe(
    Layer.provideMerge(Hr.layer),
    Layer.provideMerge(
      booksOver(database, {
        modules: [Hr.module, Assets.module],
        catalogues: [AssetRegister.actions, Employees.actions, Departments.actions],
        policies: [...LookUp.policies([Hr.lookUp, Assets.lookUp, Acquisitions.lookUp]), lee],
      }),
    ),
  );

/** Runs a case as Ana, for a new company that numbers its assets. */
export const inCompany = inCompanyWith([
  ...numbered,
  ["E", Employee.documentType],
  ["A", Asset.documentType],
]);

/** Adds an asset that its description names. */
export const newAsset = (description: string, input: Partial<Asset.CreateInput> = {}) =>
  AssetRegister.Assets.use((assets) =>
    assets.create({ category: "equipment", description, ...input }),
  );

/** At an address, which is its one line. */
export const at = (place: Option.Option<Asset.Place>) =>
  Option.match(place, {
    onNone: () => "nowhere",
    onSome: (known) => (known.kind === "address" ? known.address.lines.join() : known.warehouseId),
  });

/** Where an asset was, by its history: `"1969-12-01 Depot"`. */
export const shown = ({ startsOn, place }: Placement.Placement) => `${startsOn} ${at(place)}`;
