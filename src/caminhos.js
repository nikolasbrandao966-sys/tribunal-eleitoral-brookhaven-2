import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const raiz = path.resolve(__dirname, '..');
export const pastaDados = path.join(raiz, 'data');
export const pastaUploads = path.join(raiz, 'public', 'uploads');

// Com DATABASE_URL o banco é Postgres (Vercel). Sem ela, usa SQLite local.
export const usarPostgres = Boolean(process.env.DATABASE_URL);

// Na Vercel não existe disco que guarde arquivos: as fotos vão para o banco.
export const guardarFotoNoBanco = usarPostgres || Boolean(process.env.VERCEL);
