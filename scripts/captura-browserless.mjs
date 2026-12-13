// Captura de tela com um navegador remoto do Browserless.
// O site não precisa de navegador local: o Playwright só conecta no Chrome da nuvem.
//
// Uso:
//   BROWSERLESS_TOKEN=... npm run captura
//   BROWSERLESS_TOKEN=... npm run captura -- https://example.com
//
// O token vem da variável de ambiente BROWSERLESS_TOKEN (veja .env.example; o npm run captura lê o .env se ele existir).
import { chromium } from 'playwright-core';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const token = process.env.BROWSERLESS_TOKEN;
if (!token) {
  console.error('BROWSERLESS_TOKEN não definido. Crie o token em https://browserless.io/account');
  console.error('e rode: BROWSERLESS_TOKEN=seu-token npm run captura');
  process.exit(1);
}

const portaLocal = Number(process.env.PORT) || 3000;
const enderecoBrowserless = `wss://production-sfo.browserless.io?token=${encodeURIComponent(token)}`;
const alvo = process.argv[2] || process.env.CAPTURA_URL || `http://127.0.0.1:${portaLocal}/`;
const pastaSaida = 'capturas';

function nomeArquivo(url) {
  const limpo = new URL(url).hostname.replace(/[^a-z0-9.-]/gi, '-');
  return `browserless-${limpo}.png`;
}

const saida = path.join(pastaSaida, nomeArquivo(alvo));
await mkdir(pastaSaida, { recursive: true });

// Conecta no navegador da Browserless pelo CDP (método recomendado pela documentação).
const navegador = await chromium.connectOverCDP(enderecoBrowserless);
try {
  const contexto = navegador.contexts()[0];
  const pagina = await contexto.newPage();
  const resposta = await pagina.goto(alvo, { waitUntil: 'load', timeout: 45000 });
  await pagina.waitForTimeout(1000);

  const titulo = await pagina.title();
  const candidatos = await pagina.locator('.candidato').count();

  await pagina.screenshot({ path: saida, fullPage: true });

  console.log(`Browserless respondeu.`);
  console.log(`Página: ${alvo}`);
  console.log(`Status HTTP: ${resposta ? resposta.status() : 'sem resposta'}`);
  console.log(`Título: ${titulo}`);
  if (candidatos > 0) console.log(`Candidatos na tela: ${candidatos}`);
  console.log(`Captura salva em ${saida}`);
} finally {
  await navegador.close();
}
