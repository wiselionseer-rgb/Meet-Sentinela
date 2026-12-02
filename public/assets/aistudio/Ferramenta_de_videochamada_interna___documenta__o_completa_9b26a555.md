# Ferramenta de videochamada interna — documentação completa

Nov 29, 2026 · @joel vasiliev

## Visão geral

É uma videochamada própria no navegador, no estilo Google Meet, para reuniões pequenas da equipe com convidados externos. Roda numa VPS com Docker, sem contas de usuário, sem banco de dados e sem serviços de terceiros.

- **Quem cria reunião:** só quem sabe a senha única da equipe. O login vale 30 dias naquele navegador.
- **Quem entra:** qualquer pessoa com o link, sem senha e sem cadastro. Basta digitar o nome.
- **Tamanho:** pensada para 1 a 3 pessoas. O servidor de mídia aceita até 8 por sala.
- **Onde funciona:** navegador de computador e de celular (Chrome, Edge, Safari, Firefox), sem instalar aplicativo.
- **Idioma:** interface, avisos e mensagens de erro em português.
- **Privacidade:** áudio, vídeo, chat e quadro passam só pelo servidor da empresa. Fontes, modelo de desfoque e WebAssembly também saem do próprio servidor.

Funcionalidades: vídeo e áudio, troca de dispositivos, compartilhar tela, chat, desfoque de fundo, inverter câmera no celular, quadro colaborativo salvo por sala, volume alto no celular, tela sempre acesa e reconexão automática.

Fica de fora: gravação, convites de calendário, salas fixas com nome, contas individuais, sala de espera e legendas.

## Arquitetura

&#91;embedded content: arquitetura · navegador, nginx, app web e LiveKit\]

O navegador abre o site, a API e a sinalização pelo nginx em HTTPS, e manda a mídia direto ao LiveKit. O app web e o LiveKit compartilham a mesma chave de API: o app assina os tokens que o LiveKit confere, sem um chamar o outro.

## Stack e versões

Tudo é JavaScript: React no navegador, Express no servidor e LiveKit como servidor de mídia. As versões ficam fixas no package.json, sem `^`, para o build não mudar sozinho.

| Camada | Tecnologia | Versão |
| --- | --- | --- |
| Servidor de mídia (SFU) | LiveKit Server, imagem `livekit/livekit-server` | v1.13.11 |
| Servidor web e API | Node.js com Express | Node 24 (alpine), Express 5.3.0 |
| Tokens de acesso | livekit-server-sdk | 2.19.2 |
| Front-end | React com Vite | React 19.3.1, Vite 8.3.7, @vitejs/plugin-react 6.3.0 |
| Cliente de chamada | livekit-client | 2.23.0 |
| Componentes de chamada | @livekit/components-react, components-core, components-styles | 2.9.25, 0.12.16, 1.2.0 |
| Desfoque de fundo | @livekit/track-processors (MediaPipe) | 0.8.2 |
| Quadro | @excalidraw/excalidraw | 0.18.1 |
| Ícones | lucide-react | 1.27.0 |
| Fontes | @fontsource-variable/inter e space-grotesk | 5.3.0 |
| Proxy e HTTPS | nginx com Certbot (Let's Encrypt) | do sistema |
| Testes | Playwright com Chromium headless | — |

As bibliotecas do front ficam em `devDependencies`. Elas só entram no build, e a imagem final instala apenas `express` e `livekit-server-sdk`.

## Fluxo de uso

O app tem só duas páginas: o início (`/`), para a equipe criar reuniões, e a sala (`/r/<id>`), para todos entrarem.

1. Alguém da equipe abre o início e digita a senha da equipe. Isso é pedido uma vez a cada 30 dias por navegador.
2. Clica em "Nova reunião". O servidor gera um link assinado no formato `/r/abc-defg-hij-xxxxxxxxxx` e o navegador abre a sala.
3. Copia o link pelo botão "Copiar link" no topo e manda para os participantes.
4. Cada pessoa abre o link e cai na pré-entrada ("Pronto para entrar?"):
   - prévia da própria câmera;
   - botões Microfone e Câmera, cada um com menu para escolher o aparelho;
   - botão "Desfocar fundo" (quando o navegador suporta);
   - campo "Seu nome" e o botão "Entrar agora".
5. "Entrar agora" pede um token ao servidor e conecta ao LiveKit com o microfone e a câmera como ficaram na prévia.
6. Na chamada: logo e "Copiar link" no topo, vídeos no meio e a barra de controles embaixo.
7. Os botões da barra, na ordem: Microfone, Câmera, Desfocar fundo, Volume alto (só celular), Apresentar tela (só computador), Quadro, Chat, Sair.
8. "Sair" mostra "Você saiu da reunião", com "Entrar novamente" e "Ir para o início".

O link nunca expira. A sala do LiveKit é criada quando a primeira pessoa entra e some 5 minutos depois de ficar vazia. O mesmo link recria a sala depois, e o quadro dela continua salvo por 30 dias.

Um link inexistente ou adulterado mostra a página "Link inválido", com o texto "Peça um novo para quem convidou você".

## Funcionalidades em detalhe

Cada item abaixo diz o que a pessoa vê e como foi feito, para o outro agente reproduzir igual.

### Vídeo e áudio

- **Servidor de mídia:** LiveKit, um SFU. Cada pessoa envia um fluxo e o servidor repassa aos outros, sem misturar.
- **Qualidade:** câmera em 720p, com simulcast de mais duas camadas (180p e 360p).
- **Economia de banda:** `adaptiveStream` recebe só a resolução do tamanho do quadro na tela. `dynacast` pausa camadas que ninguém está vendo.
- **Rede:** mídia por UDP na porta 7882. Em redes que bloqueiam UDP, cai para TCP na 7881.
- **Em cada quadro:** nome da pessoa, ícone de microfone mudo e indicador de qualidade da conexão.
- **Quem fala:** ganha uma borda azul brilhante.
- **Trocar aparelho:** a setinha ao lado de Microfone e de Câmera abre a lista de dispositivos, também durante a chamada.
- **Sem câmera ou sem permissão:** a pessoa entra assim mesmo e vê os outros. Aparece o aviso "Não foi possível acessar a câmera ou o microfone…".
- **Autoplay bloqueado:** surge o botão "Ativar áudio e vídeo" para liberar o som com um toque.
- **Áudio:** um componente próprio (`CallAudio`) toca o áudio dos outros no lugar do `RoomAudioRenderer` do LiveKit. Ele é o que permite o Volume alto.

### Grade e proporção dos vídeos

- **Grade automática:** `GridLayout` do LiveKit, que se reorganiza para 1, 2 ou 3 pessoas.
- **Proporção certa:** o LiveKit esticava o quadro até a célula e cortava o vídeo. Agora cada quadro é o maior retângulo 16:9 que cabe na célula.
- **Como:** CSS container queries, com `width: min(100cqw, 100cqh * 16 / 9)` e `aspect-ratio: 16 / 9`.
- **Celular em pé:** se o vídeo chega vertical, o quadro vira 9:16 (`:has([data-lk-orientation='portrait'])`).
- **Sem corte:** `object-fit: contain`. Uma câmera 4:3 ganha faixas laterais em vez de perder o topo e a base.
- **Câmera desligada:** círculo azul com as iniciais da pessoa no lugar do vídeo.
- **Espelho:** a própria câmera frontal aparece espelhada para quem filma, como num espelho. Os outros a veem normal.
- **Textos:** os rótulos e a silhueta padrão do LiveKit, em inglês, foram trocados por um conteúdo de quadro próprio (`TileContent`).

### Compartilhar tela

- **Botão "Apresentar tela":** compartilha a tela inteira, uma janela ou uma aba, com o áudio da aba quando o navegador deixa.
- **Qualidade:** 1080p a 15 quadros por segundo.
- **Destaque automático:** quando alguém apresenta, a tela vai para o centro e os participantes ficam numa faixa lateral. Ao parar, tudo volta para a grade.
- **Rótulos:** o quadro mostra "Tela de \<nome>" e o botão vira "Parar apresentação".
- **Celular:** o botão não aparece, porque navegadores de celular não compartilham tela.

### Chat

- **Painel "Mensagens":** abre ao lado dos vídeos, com nome e hora (formato brasileiro) de cada mensagem.
- **Não lidas:** o botão Chat mostra um contador enquanto o painel está fechado.
- **Sem histórico:** usa o chat do LiveKit (`useChat`). Quem entra depois não vê as mensagens anteriores, e nada fica salvo.

### Desfoque de fundo

- **Onde:** botão "Desfocar fundo" na pré-entrada e na barra da chamada.
- **Como:** `@livekit/track-processors` com o modelo MediaPipe "selfie segmenter" e raio de desfoque 12.
- **No aparelho de quem filma:** o desfoque roda no navegador. Os outros e o servidor recebem o vídeo já desfocado.
- **Sem vazamento:** com o desfoque ligado, a câmera já é publicada processada. Ninguém vê o fundo nem por um instante.
- **Preferência lembrada:** fica no `localStorage` do navegador (chave `nw-meet-blur`).
- **Arquivos locais:** o modelo `selfie_segmenter.tflite` (250 KB) e o WebAssembly (cerca de 9 MB, comprimido pelo nginx) saem do próprio servidor.
- **Falha:** se o navegador não suporta, o botão nem aparece. Se falhar no meio, desliga e avisa "Não foi possível desfocar o fundo neste navegador.".
- **Cliques rápidos:** ligar e desligar entram numa fila, para não cruzar a inicialização do processador.

### Inverter câmera (celular)

- **Onde:** botão redondo no canto superior esquerdo do próprio vídeo.
- **Quando aparece:** só em celular ou tablet com duas ou mais câmeras, e com a câmera ligada.
- **Como:** `restartTrack({ facingMode })`, alternando entre `user` (frontal) e `environment` (traseira). A direção funciona em qualquer aparelho, enquanto os nomes das câmeras mudam de modelo para modelo.
- **Sem espelho na traseira:** o LiveKit espelha a câmera local. Uma regra CSS tira o espelho quando a traseira está ativa, para textos ficarem legíveis.
- **Desfoque:** continua ligado depois de trocar.
- **Câmera inicial:** se a pessoa escolheu a traseira na pré-entrada, o app detecta isso pelo `getSourceTrackSettings()`.
- **Falha:** tenta reabrir a câmera anterior e avisa "Não foi possível trocar de câmera.".
- **Reconexão:** depois de uma queda, a pessoa volta na câmera que estava usando.

### Quadro colaborativo

- **Abrir:** botão "Quadro" na barra. O quadro ocupa o lugar da grade, e os vídeos ficam numa faixa ao lado (computador) ou embaixo (celular).
- **Ferramentas:** Excalidraw em português e tema escuro, com seleção, retângulo, losango, elipse, seta, linha, caneta livre, texto, borracha e laser.
- **Ao vivo:** as mudanças vão aos outros a cada 80 ms. O cursor de cada pessoa aparece com nome e cor própria, atualizado a cada 50 ms.
- **Aviso:** quem está com o quadro fechado vê uma bolinha no botão quando alguém desenha.
- **Salvo por sala:** o servidor guarda um arquivo por link. Quem entra depois, até dias depois, vê tudo.
- **Validade:** o quadro é apagado 30 dias após a última edição. O limite é de 20.000 elementos.
- **Menu ☰:** Salvar como imagem (PNG ou SVG), Exportar arquivo, Limpar quadro, cor de fundo e Ajuda.
- **Limpar quadro:** apaga para todos. O Excalidraw pede confirmação.
- **Sem imagens:** a ferramenta de imagem, colar foto e arrastar arquivo estão desligados. A foto ficaria só na tela de quem colou.
- **Leve:** o código do quadro (cerca de 360 KB comprimido) só baixa quando alguém o abre. As fontes saem do próprio servidor, não da CDN do Excalidraw.

### Volume alto (celular)

- **Problema:** no celular, principalmente no iPhone, o som da chamada sai baixo mesmo no viva-voz.
- **Botão "Volume alto":** só aparece em celular e tablet.
- **Como:** o áudio de cada pessoa passa por um ganho de 3 vezes (cerca de +10 dB) e por um limitador, para os picos não estourarem.
- **Eco:** o som reforçado toca por um elemento `<audio>`, e não direto pela placa de som. Assim ele continua no caminho em que o celular cancela o eco.
- **Segurança:** o áudio original só fica mudo enquanto o reforçado está tocando de fato. Se o navegador suspender o reforço, o original volta a soar.
- **Preferência lembrada:** chave `nw-meet-boost` no `localStorage`.
- **Computador:** o botão não aparece, porque lá o reforço poderia gerar eco para os outros.

### Tela bloqueada, segundo plano e reconexão

- **Tela acesa:** durante a chamada, o app pede para a tela não apagar sozinha (Screen Wake Lock). O pedido é refeito sempre que a aba volta a ficar visível.
- **Quedas curtas:** o próprio LiveKit reconecta e aparece o aviso "Reconectando…" no rodapé.
- **Quedas longas:** tela bloqueada, app minimizado ou internet caída. Aparece a tela "Reconectando…" com o botão "Sair da reunião".
- **Volta sozinho:** quando a página fica visível e com internet, entra de novo na mesma sala. São até 5 tentativas, com esperas de 0, 1, 2, 4 e 8 segundos.
- **Mesmo estado:** volta com microfone, câmera, direção da câmera, desfoque e Volume alto como estavam. Só contam as mudanças que a pessoa fez.
- **Sem duplicata:** a reentrada usa o mesmo token e a mesma identidade, então os outros não veem a pessoa repetida.
- **Não reconecta quando:** a pessoa clicou em Sair, foi removida, a sala foi apagada ou o mesmo acesso entrou em outra aba.
- **Se desistir:** volta para a pré-entrada com "A conexão caiu e não foi possível voltar para a reunião. Tente entrar de novo.".

### Celular

- **Barra numa linha:** botões quadrados de 44 px. Ficam com 40 px abaixo de 400 px de largura e 36 px abaixo de 340 px.
- **Rótulos:** somem da tela no celular, mas continuam como nome acessível do botão para leitores de tela.
- **Sem rolagem lateral:** todas as telas cabem em 320 px de largura.
- **Sem zoom:** campos de texto com fonte de 16 px, para o iPhone não dar zoom ao tocar.
- **Pré-entrada:** Microfone e Câmera lado a lado, prévia em cima e nome embaixo.

### Marca e detalhes

- **Visual:** logo, cores e fontes da empresa, com fundo de grade, halos azuis e ondas animadas. A animação para quando o sistema pede menos movimento.
- **Copiar link:** mostra "Link copiado!". Se o navegador bloquear, mostra "Copie da barra de endereços".
- **Fora do Google:** a página tem `noindex`, e o link não vaza para outros sites pelo cabeçalho Referer.

## Segurança e controle de acesso

O link da sala é a chave: só quem tem a senha da equipe gera um link válido, e quem tem o link entra. O servidor não guarda sessões nem salas; tudo é conferido por assinatura HMAC com o `APP_SECRET`.

- **Senha da equipe:** uma só, na variável `TEAM_PASSWORD`. A comparação é em tempo constante (SHA-256 dos dois lados e `timingSafeEqual`).
- **Tentativas de senha:** no máximo 10 a cada 15 minutos por IP.
- **Sessão:** cookie `meet_session` com o valor `validade.assinatura`, onde a assinatura é o HMAC-SHA256 da validade. Vale 30 dias, com `httpOnly`, `SameSite=Lax` e `Secure`.
- **Link da sala:** 10 caracteres aleatórios mais 10 de assinatura HMAC, como `abc-defg-hij-xxxxxxxxxx`. O alfabeto tem 32 símbolos e evita confusões (sem 0, 1, l e o).
- **Link adulterado:** qualquer letra trocada invalida a assinatura e a resposta é 404 "Link de reunião inválido.".
- **Token do LiveKit:** JWT de 12 horas, com identidade aleatória (UUID) e nome de até 40 caracteres. Ele só dá acesso àquela sala: entrar, publicar, assistir e mandar dados.
- **Limites por IP:** 60 por minuto para conferir sala e pedir token, 240 por minuto para o quadro. Acima disso, 429 com `Retry-After`.
- **Tamanho das requisições:** JSON de até 4 KB, e 2 MB só no salvamento do quadro.
- **Cabeçalhos:** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` e `Permissions-Policy` liberando câmera, microfone e tela só para o próprio site.
- **Portas internas:** o Express escuta só em `127.0.0.1:3420` e a sinalização do LiveKit só em `127.0.0.1:7880`. O acesso de fora passa pelo nginx com HTTPS.
- **IP real:** o nginx sobrescreve `X-Forwarded-For` e o Express usa `trust proxy 1`, para o limite por IP não ser enganado.
- **Quadro:** cada elemento é validado (id de até 64 caracteres, tipo diferente de imagem, versão inteira). A gravação usa arquivo temporário e `rename`, numa fila por sala.
- **Container:** o app roda como o usuário `node`, sem root, com limite de memória e CPU.

Trocar o `APP_SECRET` invalida de uma vez todos os links e todos os logins. Hoje é a única forma de revogar um link.

## API do servidor

O servidor Express tem 7 rotas JSON, todas em `web/server/index.js`. Os erros sempre voltam como `{ "error": "<mensagem em português>" }`.

| Rota | Precisa de login | Entrada | Resposta | Erros |
| --- | --- | --- | --- | --- |
| `GET /api/session` | não | — | `{ authenticated }` | — |
| `POST /api/login` | não | `{ password }` | cookie e `{ authenticated: true }` | 401 "Senha incorreta.", 429 |
| `POST /api/rooms` | sim (cookie) | `{}` | 201 `{ id }` | 401 "Sessão expirada. Entre novamente." |
| `GET /api/rooms/:id` | não | — | `{ id }` | 404 "Link de reunião inválido.", 429 |
| `POST /api/token` | não | `{ room, name }` | `{ token }` | 404, 400 "Informe seu nome.", 429 |
| `GET /api/boards/:id` | não | — | `{ elements }`, sem cache | 404, 429 |
| `POST /api/boards/:id` | não | `{ elements: [...] }`, até 2 MB | `{ count }` | 400, 404, 413 "O quadro atingiu o limite de tamanho.", 429 |

Além das rotas JSON, o mesmo servidor entrega os arquivos estáticos:

- `/assets`: JavaScript e CSS do build, com cache de 1 ano (nomes com hash).
- `/mediapipe`: modelo e WebAssembly do desfoque, com cache de 7 dias.
- `/excalidraw`: fontes do quadro, com cache de 30 dias.
- Qualquer outro caminho: `index.html`, sem cache. O próprio React decide entre início e sala pela URL.

O caminho `/rtc` não chega ao Express: o nginx o repassa ao LiveKit como WebSocket.

### Salvamento do quadro

O servidor junta o que recebe com o que já tem, elemento por elemento. Vence a versão maior; no empate, o menor `versionNonce`, a mesma regra do Excalidraw.

Por isso vários participantes podem salvar ao mesmo tempo e o resultado é sempre o mesmo. Elementos apagados continuam no arquivo, marcados como apagados, para a exclusão também chegar a todos.

### Mensagens em tempo real

Quadro e cursores passam pelo próprio LiveKit, sem servidor extra de WebSocket.

| Tópico | Tipo de envio | Mensagem | Quando |
| --- | --- | --- | --- |
| `nw-board` | texto confiável (`sendText`) | `{ t: "hello" }` | ao abrir o quadro, depois de carregar o salvo |
| `nw-board` | texto confiável, só para quem pediu | `{ t: "scene", elements }` | resposta a um `hello` |
| `nw-board` | texto confiável | `{ t: "update", elements }` | elementos que mudaram, no máximo a cada 80 ms |
| `nw-board` | texto confiável | `{ t: "leave" }` | ao fechar o quadro, para sumir o cursor |
| `nw-board-pointer` | pacote descartável (`publishData`, `reliable: false`) | `{ x, y, tool, button }` | cursor, no máximo a cada 50 ms |

O chat usa o tópico padrão do componente `useChat` do LiveKit.

## Implantação

Uma VPS Linux com Docker Compose roda dois containers: o LiveKit e o app web. Na frente, o nginx do próprio sistema cuida do HTTPS com Certbot. Nos exemplos abaixo, troque `meet.suaempresa.com.br` pelo domínio da empresa.

### Estrutura de arquivos

```text
meet-interno/
  .env                  segredos (nunca versionar)
  docker-compose.yml
  livekit.yaml
  deploy/nginx-meet-interno.conf
  web/
    Dockerfile
    package.json        versões fixas
    index.html
    vite.config.js      só o plugin do React
    public/mediapipe/selfie_segmenter.tflite
    server/index.js     Express: API, quadros e arquivos estáticos
    src/
      main.jsx          escolhe Início ou Sala pela URL
      Home.jsx          senha da equipe e "Nova reunião"
      Room.jsx          pré-entrada, conexão e reentrada automática
      Conference.jsx    grade, barra de controles, tela, inverter câmera
      Whiteboard.jsx    quadro (Excalidraw), carregado sob demanda
      boardChannel.js   mensagens do quadro pelo LiveKit
      CallAudio.jsx     áudio dos outros e Volume alto
      ChatPanel.jsx     painel de mensagens
      blur.js           desfoque de fundo
      wakeLock.js       tela acesa
      device.js         detecta celular ou tablet
      CopyLinkButton.jsx, Brand.jsx, api.js, styles.css, assets/
```

### Variáveis de ambiente (.env)

| Variável | Para que serve | Como gerar |
| --- | --- | --- |
| `PUBLIC_IP` | IP público da VPS, que o LiveKit anuncia aos navegadores | o IP da máquina |
| `LIVEKIT_API_KEY` | nome da chave do LiveKit | qualquer texto curto, por exemplo `openssl rand -hex 8` |
| `LIVEKIT_API_SECRET` | assina os tokens de entrada | `openssl rand -hex 32` |
| `APP_SECRET` | assina links de sala e cookies de login | `openssl rand -hex 32` |
| `TEAM_PASSWORD` | senha da equipe para criar reuniões | escolhida pela empresa |
| `PORT` (opcional) | porta do Express dentro do container, padrão 3000 | — |
| `BOARD_DIR` (opcional) | pasta dos quadros, padrão `/app/data/boards` | — |

O app web se recusa a subir se faltar LIVEKIT\_API\_KEY, LIVEKIT\_API\_SECRET, APP\_SECRET ou TEAM\_PASSWORD. Deixe o `.env` com permissão 600.

### docker-compose.yml

```yaml
name: meet-interno

x-logging: &logging
  driver: json-file
  options:
    max-size: "10m"
    max-file: "3"

services:
  livekit:
    image: livekit/livekit-server:v1.13.11
    restart: unless-stopped
    # Rede do host evita o NAT do Docker no caminho do UDP da mídia.
    network_mode: host
    command: ["--config", "/etc/livekit.yaml", "--node-ip", "${PUBLIC_IP}"]
    environment:
      LIVEKIT_KEYS: "${LIVEKIT_API_KEY}: ${LIVEKIT_API_SECRET}"
    volumes:
      - ./livekit.yaml:/etc/livekit.yaml:ro
    mem_limit: 2g
    cpus: 3
    logging: *logging

  web:
    build: ./web
    restart: unless-stopped
    ports:
      - "127.0.0.1:3420:3000"
    environment:
      LIVEKIT_API_KEY: ${LIVEKIT_API_KEY}
      LIVEKIT_API_SECRET: ${LIVEKIT_API_SECRET}
      TEAM_PASSWORD: ${TEAM_PASSWORD}
      APP_SECRET: ${APP_SECRET}
    volumes:
      - boards:/app/data
    mem_limit: 256m
    cpus: 0.5
    logging: *logging

volumes:
  boards:
```

### livekit.yaml

```yaml
# Sinalização só em loopback: o acesso externo passa pelo nginx (HTTPS).
port: 7880
bind_addresses:
  - 127.0.0.1

rtc:
  # Mídia por uma única porta UDP; 7881/TCP é o plano B para redes sem UDP.
  udp_port: 7882
  tcp_port: 7881
  # Só a interface pública vira candidato ICE (a VPS tem várias bridges do Docker).
  interfaces:
    includes:
      - eth0

room:
  auto_create: true
  empty_timeout: 300
  departure_timeout: 20
  max_participants: 8

logging:
  level: info
  json: false
```

Confira o nome da interface pública com `ip -br addr`. Em algumas VPS ela se chama `ens3` ou `enp1s0`, e não `eth0`.

### web/Dockerfile

```dockerfile
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build
# WebAssembly do MediaPipe na mesma versão do JS instalado (o modelo vem de public/mediapipe).
RUN mkdir -p dist/mediapipe && cp -r node_modules/@mediapipe/tasks-vision/wasm dist/mediapipe/wasm
# Fontes do quadro (Excalidraw), para não depender da CDN dele.
RUN mkdir -p dist/excalidraw && cp -r node_modules/@excalidraw/excalidraw/dist/prod/fonts dist/excalidraw/fonts

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY server ./server
COPY --from=build /app/dist ./dist
RUN mkdir -p /app/data/boards && chown -R node:node /app/data
USER node
EXPOSE 3000
CMD ["node", "server/index.js"]
```

O arquivo `selfie_segmenter.tflite` (cerca de 250 KB) vem do repositório de modelos do MediaPipe e fica em `web/public/mediapipe/`.

### nginx

```nginx
server {
    listen 80;
    server_name meet.suaempresa.com.br;

    # O WebAssembly do desfoque tem ~9 MB; comprimido cai para cerca de um terço.
    gzip_proxied any;
    gzip_vary on;
    gzip_types application/wasm application/javascript text/javascript text/css application/json image/svg+xml;

    # Sinalização do LiveKit (WebSocket).
    location /rtc {
        proxy_pass http://127.0.0.1:7880;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;
        proxy_read_timeout 1h;
        proxy_send_timeout 1h;
    }

    location / {
        proxy_pass http://127.0.0.1:3420;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        # Sobrescreve (não acumula) para o limite por IP ver o IP real do cliente.
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

O Certbot acrescenta sozinho o bloco da porta 443 e o redirecionamento de HTTP para HTTPS.

### Portas

| Porta | Protocolo | Aberta na internet | Uso |
| --- | --- | --- | --- |
| 80 | TCP | sim | redireciona para HTTPS e renova o certificado |
| 443 | TCP | sim | site, API e sinalização do LiveKit (`/rtc`) |
| 7882 | UDP | sim | mídia, caminho principal |
| 7881 | TCP | sim | mídia em redes que bloqueiam UDP |
| 7880 | TCP | não, só 127.0.0.1 | sinalização do LiveKit, atrás do nginx |
| 3420 | TCP | não, só 127.0.0.1 | app web, atrás do nginx |

### Passo a passo da primeira vez

1. Criar no DNS um registro A de `meet.suaempresa.com.br` apontando para o IP da VPS.
2. Instalar Docker com o plugin Compose, nginx e Certbot (`python3-certbot-nginx`).
3. Copiar o projeto para a VPS e criar o `.env` com as variáveis acima.
4. Subir os containers: `docker compose up -d --build`.
5. Copiar a configuração do nginx para `/etc/nginx/sites-available/`, ativar em `sites-enabled`, rodar `nginx -t` e recarregar.
6. Gerar o certificado: `certbot --nginx -d meet.suaempresa.com.br`.
7. Liberar no firewall da VPS e do provedor as portas 80, 443 e 7881 em TCP e 7882 em UDP.
8. Abrir o site, entrar com a senha, criar uma reunião e testar com um segundo aparelho em outra rede (4G).

### Atualizações

- **Só o app web:** `docker compose up -d --build web`. As chamadas em andamento continuam, porque a mídia passa pelo LiveKit.
- **LiveKit:** reiniciar derruba as chamadas. Confira antes se há alguma sala ativa.
- **Quadros:** ficam no volume `boards` e sobrevivem a rebuilds.
- **Logs:** cada container guarda até 3 arquivos de 10 MB.

## Decisões técnicas e armadilhas

Estes pontos custaram tempo para descobrir. Passe-os ao outro agente antes de ele começar, para não repetir os mesmos erros.

### Rede e LiveKit

- **Rede do host:** o LiveKit roda com `network_mode: host`. O NAT do Docker no caminho do UDP piora a mídia.
- **Candidatos ICE:** com várias bridges do Docker na VPS, o LiveKit anunciava endereços internos inúteis. `interfaces.includes` com a interface pública resolve.
- **IP público:** passe `--node-ip` com o IP da VPS. Sem isso, o LiveKit pode descobrir o IP errado.
- **Sem TURN:** o TCP 7881 cobre a maioria das redes restritas. Redes corporativas que só liberam a 443 precisariam do TURN/TLS do LiveKit.
- **Sala cheia:** o navegador recebe o mesmo erro genérico de WebSocket para sala cheia e para falha de rede. A mensagem cobre os dois casos.

### Reconexão no celular

- **O que acontece:** com a tela bloqueada, o celular congela a página e o servidor encerra a conexão. O LiveKit desiste e avisa a desconexão com motivo `undefined`.
- **Decisão:** qualquer desconexão depois de conectado vira reentrada, exceto os motivos finais. São eles `CLIENT_INITIATED`, `DUPLICATE_IDENTITY`, `PARTICIPANT_REMOVED` e `ROOM_DELETED`.
- **Reentrada:** o `LiveKitRoom` ganha uma `key` nova a cada tentativa, o que força uma conexão do zero com o mesmo token.
- **Estado:** só mudanças feitas pela pessoa contam (`isUserInitiated` no `onChange` do `TrackToggle`). Uma câmera desligada pelo sistema não vira preferência.
- **iPhone:** o Safari pausa câmera e microfone em segundo plano, e nenhum código de site muda isso. A tela acesa evita o bloqueio automático, e a reentrada cobre o resto.

### Áudio baixo no celular

- **Causa no iPhone:** o WebKit usa o modo de gravação e reprodução com processamento de voz, que abaixa o volume. A saída já vai para o alto-falante.
- **O que não funciona:** `setSinkId` não troca a saída de áudio do WebRTC no iOS 26.
- **Solução:** Web Audio com ganho de 3 vezes e um `DynamicsCompressorNode` como limitador (threshold −8 dB, knee 4, ratio 20, attack 2 ms, release 150 ms).
- **Saída por `<audio>`:** o resultado vai para um `MediaStreamDestination` tocado por um elemento `<audio>`. Assim o celular continua cancelando o eco.
- **Chrome:** só entrega o áudio remoto ao Web Audio enquanto a trilha está ligada a um elemento de mídia. O elemento original fica anexado e mudo.
- **Gesto:** o `AudioContext` é criado e retomado no próprio toque do botão. Ele também é retomado a cada toque na tela e quando a aba volta a ficar visível.

### Vídeo, desfoque e câmera

- **Uma instância por trilha:** cada trilha de câmera precisa do próprio processador de desfoque, porque o anterior é destruído quando a trilha para.
- **Pré-entrada:** o `PreJoin` não troca o processador depois de montado. Ele é remontado com uma `key` diferente ao ligar ou desligar o desfoque.
- **WebAssembly do MediaPipe:** precisa ser da mesma versão do JavaScript instalado. Por isso o Dockerfile o copia de `node_modules` no build.
- **Câmera real:** com o desfoque ligado, a trilha publicada vem do processador. `getSourceTrackSettings()` lê a câmera de verdade, para saber se é frontal ou traseira.
- **Espelho:** o LiveKit espelha a câmera local pelo atributo `data-lk-facing-mode`. A regra `.conference[data-camera='environment']` desfaz isso na traseira.
- **Troca de câmera:** o LiveKit reinicia o processador de desfoque sozinho depois do `restartTrack`.

### Quadro (Excalidraw)

- **Um receptor por tópico:** o LiveKit aceita só um `registerTextStreamHandler` por tópico. O canal fica na chamada, e não no quadro, para o aviso funcionar com o quadro fechado.
- **Texto em vez de pacote:** pacotes de dados do LiveKit têm limite de tamanho. O `sendText` divide mensagens grandes sozinho, o que é preciso para mandar o quadro inteiro.
- **Mesclar:** `restoreElements` normaliza o que chega e `reconcileElements` junta com o local. O `updateScene` usa `CaptureUpdateAction.NEVER`, para mudanças dos outros não entrarem no desfazer de ninguém.
- **Detectar mudança:** `getSceneVersion` evita reenviar quando o `onChange` dispara sem mudança real. Cada elemento só vai se a versão passou da última enviada.
- **Todos salvam:** cada participante salva o que vê 1,5 s depois da última mudança e tenta de novo após 10 s se falhar. Ao ir para segundo plano ou fechar o quadro, salva o que estiver pendente.
- **Fontes locais:** `window.EXCALIDRAW_ASSET_PATH = '/excalidraw/'` antes de carregar o Excalidraw.
- **Tela de boas-vindas:** não aparece no modo colaborativo (`isCollaborating`), então não vale customizá-la.

### Interface

- **Textos em português:** o `PreJoin` aceita rótulos por props. Os quadros de vídeo precisaram de conteúdo próprio para tirar o inglês.
- **Tema do LiveKit:** as cores entram pelas variáveis `--lk-*` do `@livekit/components-styles`, apontadas para as cores da marca.
- **Tela em destaque:** o pin é refeito quando um participante sem câmera a liga, porque o placeholder não é a trilha real.

## Testes automatizados

Três roteiros de Playwright, com 108 verificações no total, rodam contra o site publicado e passam todos. Cada um abre vários navegadores Chromium sem tela, com câmera e microfone simulados, que entram juntos na mesma reunião.

| Roteiro | Verificações | O que cobre |
| --- | --- | --- |
| Geral | 49 | senha errada, criar reunião, 3 participantes, vídeo e áudio chegando, mídia por UDP 7882, proporção 16:9 e em pé, vídeo sem corte, compartilhar tela, chat com não lidas, entrar sem dispositivos, layout de celular, desfoque na prévia e na chamada, sair, link adulterado, fontes e logo, sala cheia, sem erros de JavaScript |
| Celular | 28 | tela acesa, Volume alto só no celular, áudio original mudo com o reforço, pico abaixo de 0 dB, preferência salva, barra cabendo de 320 a 400 px, queda sem internet, volta sozinho, sem participante duplicado, Sair não reconecta |
| Quadro e câmera | 31 | API do quadro (versão maior vence, empate, elemento inválido, imagem e lote acima de 2 MB recusados), desenho ao vivo entre duas pessoas, aviso de novidade, quadro salvo para quem chega depois, inverter câmera, traseira sem espelho, nenhuma requisição a servidores externos |

### Como os testes simulam o que não existe num servidor

- **Câmera e microfone:** Chromium com `--use-fake-device-for-media-stream` e `--use-fake-ui-for-media-stream`.
- **Duas câmeras:** `--use-fake-device-for-media-stream=device-count=2`, com emulação de um Pixel 7 para o app se comportar como celular.
- **Volume:** o bipe da câmera falsa já está no volume máximo. O teste injeta um sinal parecido com voz para medir o ganho, que deu cerca de +10 a +11 dB sem estourar.
- **Desenho:** conta pixels desenhados no canvas do Excalidraw do outro participante.
- **Desfoque:** compara a nitidez do vídeo recebido pelos outros. As esperas se adaptam à carga da máquina, até 20 s.
- **Queda de rede:** coloca o navegador do "celular" offline e depois online de novo.
- **Sem serviços externos:** registra toda requisição e falha se alguma sair do domínio da ferramenta.

### O que só dá para conferir em aparelho de verdade

- A troca real entre câmera frontal e traseira, porque câmeras falsas não têm direção.
- O quadro com o dedo numa tela de toque.
- O Volume alto e o eco num celular de verdade.
- A tela acesa no iPhone.

Um navegador de teste rodando na própria VPS pode aparecer conectado por um caminho interno. Isso é efeito do teste, não do app.

## Limitações conhecidas e ideias de evolução

A ferramenta cobre bem reuniões pequenas. Os limites abaixo foram escolhas conscientes para manter tudo simples.

| Limitação | Por quê | Como resolver se precisar |
| --- | --- | --- |
| Quem tem o link entra, sem sala de espera nem botão de remover | links assinados, sem contas | sala de espera com aprovação pelo criador e permissão de admin no token |
| Não dá para revogar um link só | não há banco de dados | lista de links revogados, ou validade no próprio link |
| Sem gravação | fora do escopo | LiveKit Egress gravando a sala em arquivo |
| Chat não fica salvo | chat do LiveKit só entre quem está na sala | salvar mensagens no servidor, como o quadro |
| Sem imagens no quadro | o arquivo da imagem não seria compartilhado | guardar os arquivos no servidor e sincronizar os `files` do Excalidraw |
| "Limpar quadro" apaga para todos | comportamento do Excalidraw | tirar o item do menu |
| iPhone pausa câmera e microfone em segundo plano | regra do iOS | não há solução em site; só com aplicativo nativo |
| Celular não compartilha tela | navegadores de celular não permitem | aplicativo nativo |
| Redes que só liberam a porta 443 não conectam | não há TURN/TLS | ligar o TURN embutido do LiveKit na 443, com um subdomínio próprio |
| Senha única para a equipe toda | simplicidade | login individual, por exemplo com o Google Workspace da empresa |

A ferramenta não foi testada com muitas pessoas. Para mais de 8, suba o `max_participants` e meça CPU e banda da VPS.

## Roteiro para replicar com outro agente

Exporte este documento em Markdown, anexe ao agente e cole o pedido abaixo com os dados da empresa. O agente deve construir em etapas e testar cada uma antes de seguir.

### Pedido pronto

```text
Quero uma ferramenta interna de videochamada no navegador, no estilo Google Meet,
para a minha empresa. Use a documentação anexa ("Ferramenta de videochamada
interna — documentação completa") como especificação: mesma stack, mesmas
versões, mesmas funcionalidades e as mesmas soluções para as armadilhas descritas.

Dados da minha empresa:
- Domínio: meet.<empresa>.com.br, com registro A apontando para a VPS
- Marca: logo em <arquivo>, cores <códigos>, fontes <nomes>
- Título da página inicial: "Reuniões da <empresa>"
- Pessoas por reunião: até <número>

Regras:
- Interface, avisos e erros em português.
- Nenhum serviço externo: modelo de desfoque, WebAssembly e fontes saem do
  próprio servidor.
- Gere os segredos com openssl e nunca os mostre na conversa.
- Siga a ordem do "Roteiro" da documentação e teste cada etapa com Playwright e
  câmeras falsas antes de passar para a próxima.
- No fim, rode os três roteiros de teste descritos e me diga o que só dá para
  conferir num celular de verdade.
```

### Ordem de construção

1. Infraestrutura: VPS, DNS, Docker, nginx, Certbot e portas liberadas.
2. LiveKit com o `livekit.yaml`, conferindo que a mídia passa por UDP 7882.
3. Servidor Express: login da equipe, links assinados, token, cabeçalhos e limites por IP.
4. Front básico: Início, pré-entrada e chamada com grade e barra de controles.
5. Textos em português, quadros de vídeo próprios e proporção 16:9 e 9:16.
6. Compartilhar tela com destaque automático, e o chat com não lidas.
7. Desfoque de fundo com modelo e WebAssembly servidos localmente.
8. Celular: barra numa linha, tela acesa, reentrada automática e Volume alto.
9. Inverter câmera.
10. Quadro: canal no LiveKit, Excalidraw, API de quadros e volume do Docker.
11. Marca da empresa.
12. Os três roteiros de teste completos contra o site publicado.

### O que trocar para outra empresa

- **Domínio:** `server_name` do nginx, o comando do Certbot e o domínio permitido no teste de requisições externas.
- **Logo e nome:** `src/Brand.jsx`, os ícones em `src/assets/` e o `<title>` do `index.html`.
- **Cores:** as variáveis `--ink-*` e `--wave-*` no topo de `src/styles.css`. As cores do LiveKit (`--lk-*`) já apontam para elas.
- **Textos da página inicial:** `src/Home.jsx`.
- **Prefixo `nw-`:** usado nas chaves do `localStorage` e nos tópicos do quadro. Trocar é opcional.
- **Segredos:** gerar todos de novo, nunca reaproveitar.
- **Capacidade:** `max_participants` no `livekit.yaml` e os limites de CPU e memória no Compose.
