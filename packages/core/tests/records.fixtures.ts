import * as Layer from "effect/Layer";
import * as Attachments from "../src/Attachments.ts";
import * as AuditTrail from "../src/AuditTrail.ts";
import * as BlobStore from "../src/BlobStore.ts";
import * as Notes from "../src/Notes.ts";
import { eventsLayer } from "./events.fixtures.ts";

/** Everything the services take but the blob store, in memory. */
const stores = Layer.mergeAll(
  Notes.layerRepositoryMemory,
  Attachments.layerRepositoryMemory,
  AuditTrail.layerMemory,
).pipe(Layer.provideMerge(eventsLayer));

/** Notes, attachments and the audit trail in memory, over a blob store of the test's. */
export const recordsOver = <R>(blobs: Layer.Layer<BlobStore.BlobStore, never, R>) =>
  Layer.mergeAll(Notes.layer, Attachments.layer({ maxBytes: 1000 })).pipe(
    Layer.provideMerge(Layer.merge(stores, blobs)),
  );

/** Notes, attachments and the audit trail, all in memory. */
export const recordsLayer = recordsOver(BlobStore.layerMemory);
