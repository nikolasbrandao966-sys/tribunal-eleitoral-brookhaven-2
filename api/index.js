// Entrada da Vercel: a mesma aplicação Express, como função.
const configurado = Boolean(process.env.DATABASE_URL);

let handler;

if (configurado) {
  const { default: app } = await import('../server.js');
  handler = app;
} else {
  handler = (req, res) => {
    res.statusCode = 500;
    res.setHeader('content-type', 'text/plain; charset=utf-8');
    res.end(
      'Falta a variável DATABASE_URL. Crie um banco Postgres na Vercel e conecte o projeto a ele.'
    );
  };
}

export default handler;
