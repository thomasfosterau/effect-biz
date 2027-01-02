import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Effect from "effect/Effect";
import { hostOver, signIn, user } from "../../../core/tests/party/Api.fixtures.ts";
import { as } from "../../../core/tests/party/fixtures.ts";
import { sqlite } from "../databases.ts";
import { servicesOn } from "./stores.ts";

export { clients, sendRpc } from "../../../core/tests/party/Api.fixtures.ts";

/** Parties over both surfaces, on SQLite. */
export const host = hostOver(servicesOn(sqlite.database));

/** Runs a test as Ana, from whom its requests are too. */
export const asHost = <A, E, R>(self: Effect.Effect<A, E, R>) =>
  Effect.andThen(signIn(user("ana")), self).pipe(
    Tenancy.withCompany(Tenancy.CompanyId.make("0190a6e4-1c2d-7abc-8def-0000000000c1")),
    as("ana"),
  );
