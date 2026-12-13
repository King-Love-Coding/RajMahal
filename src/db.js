import 'dotenv/config';
import sql from 'mssql';
export { sql };
let pool;
export const getPool = async () => (pool ??= await new sql.ConnectionPool({
  server: process.env.DB_SERVER, database: process.env.DB_NAME,
  user: process.env.DB_USER, password: process.env.DB_PASSWORD,
  options: { encrypt: true, trustServerCertificate: process.env.DB_TRUST_CERT === 'true' },
}).connect());
