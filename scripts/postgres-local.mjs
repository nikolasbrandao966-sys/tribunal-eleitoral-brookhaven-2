// Postgres local de teste (PGlite), somente para desenvolvimento.
// Uso: node scripts/postgres-local.mjs
// Depois: DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres npm start
import { PGlite } from '@electric-sql/pglite';

const { PGLiteSocketServer } = await import('@electric-sql/pglite-socket');

const porta = Number(process.env.PGPORT) || 55432;
const db = await PGlite.create({ dataDir: process.env.PGDATA || 'data/pglite' });
const servidor = new PGLiteSocketServer({ db, port: porta, host: '127.0.0.1' });

await servidor.start();
console.log(`Postgres de teste em postgres://postgres@127.0.0.1:${porta}/postgres`);

const encerrar = async () => {
  await servidor.stop();
  await db.close();
  process.exit(0);
};
process.on('SIGINT', encerrar);
process.on('SIGTERM', encerrar);
