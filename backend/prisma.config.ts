import 'dotenv/config';
import { defineConfig, env } from 'prisma/config';

const migratorUrl = process.env.MIGRATOR_DATABASE_URL?.trim();

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  ...(migratorUrl
    ? {
        datasource: {
          url: env('MIGRATOR_DATABASE_URL'),
        },
      }
    : {}),
});
