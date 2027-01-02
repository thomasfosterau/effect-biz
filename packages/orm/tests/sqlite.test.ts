import { batch, sqlite } from "./databases.ts";
import { suites } from "./suite.ts";

suites(sqlite);
// D1 has no in-process database, and its SQL is SQLite's.
suites(batch);
