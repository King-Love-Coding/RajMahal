import bcrypt from 'bcryptjs';
import { getPool, sql } from '../src/db.js';
const [email, password, name = 'Administrator'] = process.argv.slice(2);
if (!email || !password || password.length < 12) { console.error('Usage: npm run create-admin <email> <password(12+ chars)> [name]'); process.exit(1); }
const db = await getPool();
await db.request().input('e', sql.NVarChar, email).input('h', sql.NVarChar, await bcrypt.hash(password, 12)).input('n', sql.NVarChar, name)
  .query(`INSERT Users(RoleId,Email,PasswordHash,FullName) SELECT RoleId,@e,@h,@n FROM Roles WHERE Name='Admin'`);
console.log('Admin created'); process.exit(0);
