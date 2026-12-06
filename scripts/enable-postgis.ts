import { neon } from '@neondatabase/serverless';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error(
    'Error: DATABASE_URL environment variable is required to enable PostGIS on Neon PostgreSQL.',
  );
  process.exit(1);
}

const sql = neon(databaseUrl);

async function main() {
  await sql`CREATE EXTENSION IF NOT EXISTS postgis;`;
  console.log('PostGIS extension is enabled on Neon PostgreSQL.');
}

main().catch((err) => {
  console.error('Failed to enable PostGIS extension:', err);
  process.exit(1);
});
