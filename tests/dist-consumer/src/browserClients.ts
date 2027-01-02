/**
 * A module's typed clients (`./<module>/Client`) are for browsers, so a
 * bundle of one must hold no server code. Bundles each from the emitted
 * `dist/` as an application's bundler would, and fails on a builtin of Node, a
 * package left unresolved, or a module that only a host runs: services,
 * storage, authorisation and the serving of HTTP or RPC.
 *
 * A bundler drops what a module doesn't use, but keeps a top-level call that
 * it can't tell is pure. So a schema that shares a file with a service can
 * bring the service's dependencies along: move the schema to a file of its
 * own, or mark the call `@__PURE__`.
 */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { build } from "vite-plus";
import { CheckFailed, manifestOf, packageDirectory, report, runCheck } from "./dist.ts";

/**
 * What only a host runs, by the path of the file it was emitted to. Not the
 * router, nor the reading of a request: effect-jsonapi's `Endpoint` brings
 * them in with its middleware, whoever uses it.
 */
const SERVER = [
  /\/@thomasfosterau\/(?:effect-auth|effect-domain)\//,
  /\/effect\/dist\/(?:sql|workflow|cluster|persistence)\//,
  /\/effect\/dist\/(?:http-api\/HttpApiBuilder|http\/HttpServer|rpc\/RpcServer)\.js$/,
  /\/packages\/core\/dist\/(?:.*\/)?(?:Authorization|Dispatcher|Entity|EventRecorder|Memory|Outbox|UnitOfWork|service|api)(?:-[\w-]{8})?\.js$/,
];

const Manifest = Schema.Struct({
  exports: Schema.Record(Schema.String, Schema.Struct({ default: Schema.String })),
});

/** What of `file` a browser would load: the modules in its bundle, and whatever was left out of it. */
const contentsOf = Effect.fn("contentsOf")(function* (root: string, file: string) {
  const built = yield* Effect.tryPromise({
    try: () =>
      build({
        root,
        configFile: false,
        logLevel: "silent",
        build: {
          write: false,
          minify: false,
          target: "esnext",
          rolldownOptions: {
            input: file,
            // An application's entry uses what it imports; here that is every export.
            preserveEntrySignatures: "strict",
          },
        },
      }),
    catch: (cause) => new CheckFailed({ message: `${file} can't be bundled: ${String(cause)}` }),
  });
  const chunks = Array.flatMap(Array.ensure(built), (each) =>
    "output" in each ? Array.filter(each.output, (output) => output.type === "chunk") : [],
  );
  const names = Array.map(chunks, ({ fileName }) => fileName);
  return {
    modules: Array.flatMap(chunks, ({ modules }) =>
      Record.keys(Record.filter(modules, ({ renderedLength }) => renderedLength > 0)),
    ),
    external: Array.filter(
      Array.flatMap(chunks, ({ imports, dynamicImports }) => [...imports, ...dynamicImports]),
      (name) => !Array.contains(names, name),
    ),
  };
});

const check = Effect.gen(function* () {
  const path = yield* Path.Path;
  const root = yield* packageDirectory("core");
  const { exports } = yield* manifestOf("core", Manifest);

  /** What of one entry's bundle has no place in a browser. */
  const leaksOf = (entry: string) =>
    Effect.map(contentsOf(root, path.join(root, entry)), ({ modules, external }) => [
      ...external,
      ...Array.filter(
        modules,
        (module) =>
          module.startsWith("__vite-browser-external") ||
          Array.some(SERVER, (pattern) => pattern.test(module)),
      ),
    ]);

  const clients = Record.toEntries(Record.filter(exports, (_, key) => key.endsWith("/Client")));
  const leaks = yield* Effect.forEach(
    clients,
    ([key, entry]) =>
      Effect.map(leaksOf(entry.default), (names) =>
        Array.map(names, (name) => `${key} brings server code into a browser: ${name}`),
      ),
    { concurrency: 1 },
  );
  // Sanity: the handlers need the services, so a check that finds nothing in
  // their bundle would pass whatever a client held.
  const served = yield* leaksOf("dist/purchasing/HttpApi.js");
  yield* report(
    [
      ...Array.flatten(leaks),
      ...(Array.isReadonlyArrayNonEmpty(clients) ? [] : ["sanity check failed: no client"]),
      ...(Array.isReadonlyArrayNonEmpty(served)
        ? []
        : ["sanity check failed: no server code found in purchasing's handlers"]),
    ],
    `browser clients: none of ${clients.length} holds server code`,
  );
});

runCheck(check);
