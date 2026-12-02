# Guia de Hospedagem na Hostinger via GitHub

Este projeto está pronto para subir no **GitHub** e conectar diretamente na **Hostinger** (tanto em **Hospedagem Web Node.js** quanto em **VPS com Docker / Coolify / Nginx**).

## 1. Subir o projeto para o GitHub

Crie um repositório **privado** no GitHub e envie os arquivos do projeto. O arquivo `.gitignore` já garante que `.env`, `node_modules/`, `dist/` e `data/` nunca sejam enviados.

## 2. Variáveis de Ambiente obrigatórias na Hostinger

Configure estas variáveis no painel da Hostinger (não coloque senhas no código):

| Variável | Descrição | Exemplo |
| --- | --- | --- |
| `NODE_ENV` | Modo produção | `production` |
| `TEAM_PASSWORD` | Senha administrativa da equipe | `SuaSenhaForteAqui` |
| `APP_SECRET` | Chave fixa para manter links assinados válidos após reinício (gere com `openssl rand -hex 32`) | *(64 caracteres hex)* |
| `DATA_DIR` | Pasta de persistência dos quadros e auditorias (opcional) | `./data` |

> A variável `PORT` é injetada automaticamente pela Hostinger (padrão `3000`).

## 3. Opção A — Hostinger Node.js Web App (GitHub direto)

1. No hPanel da Hostinger, acesse **Websites → Adicionar site → Node.js Web App**.
2. Conecte sua conta do **GitHub** e selecione o repositório.
3. Configure os campos da Hostinger:
   - **Versão do Node:** `22` (ou `20+`)
   - **Arquivo de entrada:** `server.cjs` (compatível com o LiteSpeed da Hostinger em todas as versões do Node; `server.js` também funciona no Node 22+)
   - **Build command:** `npm run build`
   - **Start command:** `npm start` (ou `node server.cjs`)
4. Adicione as variáveis de ambiente (`TEAM_PASSWORD`, `APP_SECRET`, `NODE_ENV=production`). Se aparecer `GEMINI_API_KEY` ou `APP_URL` preenchidos automaticamente, pode remover clicando no **X**.
5. Ative o **SSL/HTTPS gratuito** no domínio — câmera, microfone e Web Crypto exigem HTTPS.
6. Faça o deploy. O endpoint `/api/health` confirma que o servidor está ativo.

## 4. Opção B — Hostinger VPS (Docker / GitHub)

Na VPS da Hostinger (Ubuntu com Docker ou painel Coolify/EasyPanel):

```bash
git clone <url-do-seu-repositorio>
cd <pasta-do-projeto>
cp .env.example .env
# Edite o .env preenchendo TEAM_PASSWORD e APP_SECRET
docker compose up -d --build
```

No proxy reverso (Nginx/Caddy/Traefik), aponte o domínio HTTPS para `http://127.0.0.1:3000` habilitando suporte a **WebSocket** (`Upgrade` e `Connection: upgrade`) para a rota `/ws`.
