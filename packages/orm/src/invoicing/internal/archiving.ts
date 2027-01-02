/** Archiving and restoring, which invoices and credit notes do alike. */

import type * as Audit from "@thomasfosterau/effect-biz/Audit";
import type * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
import {
  type documents,
  expecting,
  type Happened,
} from "@thomasfosterau/effect-biz/ProviderInternal";
import type * as Repository from "@thomasfosterau/effect-biz/Repository";
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Effect from "effect/Effect";

/** What either kind of document has. */
interface Kept extends Audit.Audited {
  readonly companyId: Tenancy.CompanyId;
  readonly status: Invoice.Status;
}

/** Archives a draft or a voided document, or restores it, and records that it was. */
export const archiving =
  <A extends Kept, K extends A["id"] & string>({
    entity,
    repository,
    store,
    unitOfWork,
    eventOf,
  }: {
    readonly entity: string;
    readonly repository: Pick<Repository.Port<A, K>, "archive" | "restore">;
    readonly store: ReturnType<typeof documents<A, K>>;
    readonly unitOfWork: UnitOfWork.UnitOfWork["Service"];
    readonly eventOf: (verb: "archive" | "restore", stored: A) => Happened;
  }) =>
  (verb: "archive" | "restore") =>
  (id: K, version?: number) =>
    UnitOfWork.within(
      unitOfWork,
      Effect.gen(function* () {
        const current = yield* store.load(id, version);
        yield* expecting(entity, current, ["draft", "voided"], verb);
        const stored = yield* repository[verb](id, current.audit.version);
        yield* store
          .record(stored, [eventOf(verb, stored)])
          .pipe(Tenancy.withCompany(stored.companyId));

        return stored;
      }),
    );
