/** Adds the demo tenant to the database `DATABASE_FILE` or `DATABASE_URL` names. */
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Access from "./Access.ts";
import * as Database from "./Database.ts";
import * as Demo from "./Demo.ts";
import * as Seed from "./Seed.ts";
import * as Services from "./Services.ts";

const services = Services.layer.pipe(
  Layer.provide([Database.layer, Layer.succeed(Access.Directory, Demo.accounts)]),
  Layer.provide(NodeServices.layer),
);

NodeRuntime.runMain(Seed.run.pipe(Effect.provide(services)));
