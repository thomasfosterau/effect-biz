import { batch, sqlite } from "../databases.ts";
import { timelineSuite } from "./suite.ts";

timelineSuite(sqlite);
timelineSuite(batch);
