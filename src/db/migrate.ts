import { migrate } from "drizzle-orm/postgres-js/migrator";
import { closeDb, db } from "./client.ts";

await migrate(db, { migrationsFolder: "drizzle" });
console.log("Migrations applied.");
await closeDb();
