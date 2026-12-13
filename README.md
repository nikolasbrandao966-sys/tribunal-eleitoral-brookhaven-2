# Tribunal Eleitoral de Brookhaven 2 — Justiça e Democracia

Site de resultados eleitorais de um servidor de roleplay, inspirado no site de resultados do TSE.
A página pública lê tudo do banco SQLite. Tudo o que você muda no painel aparece no site.

## Como rodar

```bash
npm install
npm start
```

O site abre em **http://localhost:3000**.
O painel administrativo fica em **http://localhost:3000/admin**.

Para usar outra porta: `PORT=8080 npm start`.

## Senha do administrador

- Usuário: `admin`
- Senha padrão: **brookhaven2026**

A senha é lida da variável de ambiente `ADMIN_PASSWORD`. Se ela não estiver definida, o sistema usa a senha padrão e mostra um aviso no login e no painel.

Para trocar a senha:

```bash
ADMIN_PASSWORD="sua-nova-senha" npm start
```

Também vale definir `SESSION_SECRET` com um texto longo e aleatório em produção:

```bash
ADMIN_PASSWORD="sua-senha" SESSION_SECRET="um-texto-bem-grande-e-secreto" npm start
```

## O que tem no site

### Página pública (`/`)

- Cabeçalho com o logo, seletor de eleição e menu (Resultados ativo).
- Filtros de região e turno (1º e 2º), aba do cargo.
- Cartões “Dados Gerais” e “Votação” com atualização, vagas, seções e barras de progresso.
- Cards de candidato com foto, partido e número, nome, selo de 2º turno, percentual e total de votos.
- Candidatos ordenados por votos. Percentual calculado sobre os votos válidos (nominais).
- Busca por nome, botão Atualizar e janela de explicação.
- Layout responsivo para celular.

### Administração (`/admin`)

- Login com senha e sessão em cookie (8 horas).
- Painel com totais do sistema.
- CRUD de eleições, cargos, regiões e candidatos, com validação e mensagens em português.
- Candidatos com foto por URL ou upload (JPG, PNG, WEBP ou GIF, até 4 MB). Sem foto, aparece a imagem padrão.
- Tela **Votação / Apuração**: define o total de votos de cada candidato, soma votos rapidamente e mostra a porcentagem na hora.
- Na mesma tela: votos brancos, nulos, abstenções, seções totalizadas e total de seções.

## Banco de dados

- Arquivo: `data/tribunal.db` (SQLite, criado sozinho na primeira execução).
- Tabelas: `elections`, `positions`, `regions`, `candidates`, `results`, `votes`.
- Dados de exemplo na primeira execução: eleição 2026, cargo Presidente, 2º turno, Brasil,
  Flávio Bolsonaro (PL 22) com 56.104.503 votos e Lula (PT 13) com 53.879.538 votos,
  499.248 seções e 125.275.835 votos no total.

Para começar do zero, pare o servidor e apague a pasta `data/`. Na próxima execução o seed roda de novo.

## Site publicado (Freebuff Sites)

- Produção: https://tribunal-eleitoral-de-brookhaven-2-1gu0za.freebuff.site
- Preview: https://tribunal-eleitoral-de-brookhaven-2-1gu0za-preview.freebuff.site

A versão publicada roda em Cloudflare Workers, com banco D1 e fotos no R2. O código fica em `worker/src/index.js` e o manifesto de publicação em `sites-manifest.json`.

Cada ambiente (preview e produção) tem o próprio banco. O banco local do Node (`data/tribunal.db`) é separado dos dois.

### Trocar a senha do admin no site publicado

1. Abra o painel do Freebuff e entre em **Sites**.
2. Escolha o site **Tribunal Eleitoral de Brookhaven 2** e abra **Secrets**.
3. Crie ou edite o segredo **ADMIN_PASSWORD** com a nova senha.
4. Salve e recarregue `/admin` no site.

Enquanto `ADMIN_PASSWORD` não existir em produção, o login do admin fica bloqueado por segurança. O site público continua no ar. No preview, a senha padrão `brookhaven2026` funciona para testes.

## Publicar no GitHub

O repositório está em https://github.com/nikolasbrandao966-sys/tribunal-eleitoral-brookhaven-2.

Para atualizar o código local para o GitHub:

```bash
git remote add origin https://github.com/nikolasbrandao966-sys/tribunal-eleitoral-brookhaven-2.git
git branch -M main
git push -u origin main
```

O arquivo `data/tribunal.db` e a pasta `public/uploads/` ficam fora do repositório (veja `.gitignore`).
Cada instalação cria o banco e o seed sozinha.

## Publicar na Vercel

A Vercel não guarda arquivos no disco. Por isso o site usa Postgres (em vez de SQLite) e
guarda as fotos no próprio banco. O código já está pronto: veja `api/index.js`, `vercel.json`,
`src/db-pg.js` e `src/dados.js`.

1. O repositório no GitHub já está pronto.
2. Em **vercel.com/new**, escolha o repositório e importe. Não precisa mexer em build nem em saída.
3. No projeto da Vercel, abra **Storage** (ou **Marketplace**) e crie um banco **Postgres** (Neon).
   Conecte o banco ao projeto: a Vercel cria a variável `DATABASE_URL` sozinha.
4. Em **Settings → Environment Variables**, crie:
   - `ADMIN_PASSWORD` com a senha do painel;
   - `SESSION_SECRET` com um texto longo e aleatório.
5. Faça o deploy (ou **Redeploy**). Na primeira abertura o site cria as tabelas e os dados de exemplo.

Endereço do painel: `https://SEU-PROJETO.vercel.app/admin`.

Observações:

- Sem `DATABASE_URL` a aplicação na Vercel mostra um aviso pedindo o banco.
- Fotos enviadas na Vercel ficam no banco, com limite de 2 MB por imagem.
- Para trocar a senha depois, edite `ADMIN_PASSWORD` na Vercel e faça um novo deploy.

## Testar o modo Postgres sem a Vercel

O projeto traz um Postgres de teste (PGlite) para conferir o mesmo código que roda na Vercel:

```bash
npm run pg:local

# em outro terminal
DATABASE_URL=postgres://postgres@127.0.0.1:55432/postgres ADMIN_PASSWORD=senha-de-teste npm start

# em outro terminal
ADMIN_PASSWORD=senha-de-teste PORT=3100 node server.js
bash scripts/teste-rotas.sh 3100
```

## Captura de tela com navegador remoto (Browserless)

O projeto tem um fluxo de captura de tela em `scripts/captura-browserless.mjs`.
Ele abre a página pública em um Chrome remoto da [Browserless](https://browserless.io)
e salva a imagem em `capturas/`. Não precisa instalar navegador na sua máquina:
o `playwright-core` só conecta no navegador da nuvem, pelo CDP.

1. Crie uma conta em https://browserless.io/account e copie o token em **Manage API keys**.
2. Coloque o token na variável de ambiente `BROWSERLESS_TOKEN` (ou no seu `.env`, que não vai para o Git).
   O `.env.example` já tem a variável vazia, esperando o valor. Para usar um `.env`, copie: `cp .env.example .env`.

```bash
# com o site rodando em http://localhost:3000
BROWSERLESS_TOKEN=seu-token npm run captura

# em qualquer página pública
BROWSERLESS_TOKEN=seu-token npm run captura -- https://example.com
```

O script mostra o status HTTP, o título da página e o número de candidatos encontrados.
A imagem gerada é `capturas/browserless-<host>.png`. Nada mais do site depende da Browserless.

## Tecnologia

Local: Node.js 22.13 ou mais novo (testado no Node 24), Express, EJS e SQLite nativo (`node:sqlite`).
Vercel: o mesmo Express como função, com Postgres pelo driver `pg`.
Sites da Freebuff: Cloudflare Workers, D1 e R2 (`worker/src/index.js`).
Nenhuma versão precisa de etapa de build.
