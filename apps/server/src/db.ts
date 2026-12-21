import { createDatabase } from '@collab-docs/db';
import { config } from './config';

export const { db, pool } = createDatabase(config.DATABASE_URL);
