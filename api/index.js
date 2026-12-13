// Entrada da Vercel: a mesma aplicação Express, como função.
export default async function handler(req, res) {
  if (!process.env.DATABASE_URL) {
    res.statusCode = 500;
    res.setHeader('content-type', 'text/plain; charset=utf-8');
    res.end(
      'Falta a variável DATABASE_URL. Crie um banco Postgres na Vercel e conecte o projeto a ele.'
    );
    return;
  }

  const { default: app } = await import('../server.js');
  return app(req, res);
}
