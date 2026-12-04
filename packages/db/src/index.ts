import { env } from "@PersonalityTest/env/server";
import { drizzle } from "drizzle-orm/mysql2";
import mysql from "mysql2/promise";
// biome-ignore lint/performance/noNamespaceImport: Drizzle requires the complete table and relation schema.
import * as schema from "./schema";

// A container owns one pool. Creating a pool for every login leaks idle connections.
const pool = mysql.createPool({ uri: env.DATABASE_URL, connectTimeout: 5000 });
// The cloud database proxy does not fully support prepared statements.
pool.execute = pool.query as typeof pool.execute;

const database = drizzle({ client: pool, mode: "default", schema });

export function createDb() {
	return database;
}

export const db = database;
