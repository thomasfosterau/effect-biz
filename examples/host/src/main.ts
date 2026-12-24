/** Serves the host, on this machine only: anybody can say they are anybody. */
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Config from "effect/Config";
import * as Layer from "effect/Layer";
import { createServer } from "node:http";
import * as Access from "./Access.ts";
import * as Database from "./Database.ts";
import * as Demo from "./Demo.ts";
import * as Host from "./Host.ts";
import * as Seed from "./Seed.ts";

const server = NodeHttpServer.layerConfig(createServer, {
  host: Config.succeed("127.0.0.1"),
  port: Config.Port("PORT").pipe(Config.withDefault(3000)),
});

const main = Layer.effectDiscard(Seed.run).pipe(
  Layer.provide(Host.layer()),
  Layer.provide([server, Database.layer, Layer.succeed(Access.Directory, Demo.accounts)]),
  Layer.provide(NodeServices.layer),
);

NodeRuntime.runMain(Layer.launch(main));
