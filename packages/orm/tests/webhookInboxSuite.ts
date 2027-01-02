import { layer } from "@effect/vitest";
import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import * as Testing from "@thomasfosterau/effect-biz/Testing";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as WebhookInbox from "../src/WebhookInbox.ts";
import type { On } from "./databases.ts";

/** The contract of core's webhook inbox, on one database. */
export const webhookInboxSuite = <E>({ name, database, guard }: On<E>): void =>
  layer(
    WebhookInbox.layer.pipe(
      Layer.provide(Layer.effectDiscard(Effect.orDie(Migrator.run([WebhookInbox.module])))),
      Layer.provideMerge(database),
    ),
    { buildPerTest: true, excludeTestServices: true },
  )(`the webhook inbox's contract, ${name}`, (it) => {
    Array.forEach(Testing.webhookInboxContract(), (contractCase) =>
      it.effect(contractCase.name, (ctx) => Effect.andThen(guard(ctx), contractCase.run)),
    );
  });
