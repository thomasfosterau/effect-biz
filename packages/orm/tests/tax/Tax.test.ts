/** Integration: stored tax codes and settings, on SQLite and D1's batch commit. */
import { batch, sqlite } from "../databases.ts";
import { taxSuite } from "./suite.ts";

taxSuite(sqlite);
taxSuite(batch);
