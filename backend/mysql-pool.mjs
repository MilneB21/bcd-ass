import mysql from "mysql2/promise";

let pool;

export function getMysqlPool() {
  if (pool) return pool;

  const user = process.env.BCD_DB_USER;
  const password = process.env.BCD_DB_PASSWORD;
  if (!user || !password) {
    throw new Error("Set BCD_DB_USER and BCD_DB_PASSWORD in the server environment.");
  }

  pool = mysql.createPool({
    host: process.env.BCD_DB_HOST || "127.0.0.1",
    port: Number(process.env.BCD_DB_PORT || 3306),
    user,
    password,
    database: process.env.BCD_DB_NAME || "bcd_traceability",
  });
  return pool;
}
