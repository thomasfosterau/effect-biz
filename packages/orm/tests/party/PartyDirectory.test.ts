import { batch, sqlite } from "../databases.ts";
import { everySuite } from "./suites.ts";

everySuite(sqlite);
everySuite(batch);
