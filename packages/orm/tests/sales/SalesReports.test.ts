import { batch, sqlite } from "../databases.ts";
import { salesReportsSuite } from "./salesReportsSuite.ts";

salesReportsSuite(sqlite);
salesReportsSuite(batch);
