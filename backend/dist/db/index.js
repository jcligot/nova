import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema.js';
const connectionString = process.env.DATABASE_URL || 'postgresql://annumica_user:Annumica*29200@192.168.1.176:5633/annumica';
const client = postgres(connectionString);
export const db = drizzle(client, { schema });
//# sourceMappingURL=index.js.map