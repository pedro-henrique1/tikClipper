<div align="center">

# 🎬 TikClipper

**Cortes automáticos de vídeos longos para TikTok, Shorts e Reels.**

Transcreve com Whisper, detecta os melhores momentos com IA e exporta clips horizontais 16:9 com legendas automáticas.

<video src="./.github/assets/gifs.mp4" width="800" controls autoplay loop muted playsinline></video>

</div>

---

## ⚙️ Como funciona

```
Vídeo longo  →  Transcrição (Whisper)  →  Scoring IA  →  Clips 9:16 + Legendas
```

---

## 🛠 Pré-requisitos

| Dependência | Versão                  |
| ----------- | ----------------------- |
| Node.js     | 18+                     |
| FFmpeg      | qualquer versão recente |
| whisper.cpp | compilado localmente    |

**Instalar whisper.cpp:**

```bash
git clone https://github.com/ggerganov/whisper.cpp
cd whisper.cpp && make
./models/download-ggml-model.sh base
```

> Por padrão, o TikClipper procura o whisper.cpp em `../whisper.cpp`.
> Mude com a variável `WHISPER_CPP_PATH`.

**Instalar dependências do projeto:**

```bash
npm install
```

---

## 🚀 Uso — CLI

### Subcomandos

| Comando           | O que faz                                                   |
| ----------------- | ----------------------------------------------------------- |
| `cut <video>`     | **Pipeline completo** — transcreve → detecta → exporta      |
| `upload <path>`   | Envia clips `.mp4` já existentes para o TikTok              |
| `analyze <video>` | Transcreve + scoring IA → salva `clips.json` (sem exportar) |
| `render <video>`  | Exporta clips de um `clips.json` já existente (pula IA)     |
| `stats <video>`   | Exibe estatísticas de um `clips.json` existente             |
| `download <url>`  | Baixa vídeo (YouTube, TikTok, etc.) para `./videos`         |
| `enqueue <type> <input>` | Enfileira tarefa (`download`, `cut`, `render`) no RabbitMQ |
| `queue-status`    | Monitora filas do RabbitMQ e jobs no Redis em tempo real    |
| `job-status <id>` | Consulta o progresso e status de um job específico          |
| `cancel-job <id>` | Cancela um job pendente ou em execução (via Redis Pub/Sub)  |
| `enqueue <type> <inputPath>` | Envia uma tarefa para processamento em background |
| `job-status <jobId>` | Acompanha o status e o progresso de uma tarefa em tempo real |
| `cancel-job <jobId>` | Cancela uma tarefa pendente ou em execução |
| `queue-status` | Monitora as filas do RabbitMQ e os jobs no Redis |

### Flags

| Flag               | Descrição                                              |
| ------------------ | ------------------------------------------------------ |
| `--no-karaoke`     | Desabilita timestamps por palavra (karaoke word-by-word) |
| `--debug`          | Exibe logs internos detalhados (paths, timings…)       |
| `--quiet`          | Suprime todo output; exibe apenas o resultado final    |
| `--upload`         | Faz upload automático para o TikTok após exportar      |
| `--cookies <path>` | Caminho para o `cookies.json` (requerido com --upload) |
| `--caption <text>` | Legenda customizada para o upload                      |

### Exemplos

```bash
# Pipeline completo
npm run cli -- cut ./meu-podcast.mp4

# Desabilitar legendas karaoke (ativas por padrão)
npm run cli -- cut ./meu-podcast.mp4 --no-karaoke

# Logs internos detalhados (paths, tempos, whisper output)
npm run cli -- cut ./meu-podcast.mp4 --debug

# Modo silencioso — só exibe o resumo final
npm run cli -- cut ./meu-podcast.mp4 --quiet

# Só análise IA (gera clips.json, sem renderizar)
npm run cli -- analyze ./meu-podcast.mp4

# Re-exportar a partir de uma análise já feita (muito mais rápido)
npm run cli -- render ./meu-podcast.mp4

# Ver estatísticas dos clips detectados
npm run cli -- stats ./meu-podcast.mp4

# Enfileirar tarefas para processamento em background
npm run cli -- enqueue download "https://exemplo.com/video"
npm run cli -- enqueue cut ./inputs/meu-podcast.mp4
npm run cli -- enqueue render ./inputs/meu-podcast.mp4

# Acompanhar o progresso (atualiza a cada segundo; encerra ao concluir ou com Ctrl+C)
npm run cli -- job-status <jobId>

# Cancelar uma tarefa pelo Job ID informado ao enfileirar
npm run cli -- cancel-job <jobId>

# Monitorar filas e tarefas
npm run cli -- queue-status

# Upload automático para o TikTok após exportar
npm run cli -- cut ./meu-podcast.mp4 --upload --cookies ./cookies.json

# Upload com legenda customizada
npm run cli -- cut ./meu-podcast.mp4 --upload --cookies ./cookies.json --caption "🔥 Esse momento foi surreal"

# Upload de clips já exportados (sem refazer o processamento)
npm run cli -- upload ./output/meu-podcast --cookies ./cookies.json

# Upload de um único clip
npm run cli -- upload ./output/meu-podcast/clip-001.mp4 --cookies ./cookies.json

# Baixar vídeo e enfileirar processamento no worker (Docker / RabbitMQ)
npm run cli -- download "https://www.youtube.com/watch?v=..."
npm run cli -- enqueue cut ./videos/meu-podcast.mp4 --target 5 --min-duration 15 --max-duration 90
npm run cli -- enqueue render ./videos/meu-podcast.mp4 --no-karaoke
npm run cli -- queue-status
npm run cli -- job-status <jobId>
npm run cli -- cancel-job <jobId>

# Ajuda
npm run cli -- --help
npm run cli -- cut --help
```

### Saída esperada

```
🎬 Processing: meu-podcast.mp4

🎧 Extracting audio...
  Transcribing ▓▓▓▓▓▓▓░░░ 45% | ETA: 7m10s
🎙 Transcription done — 142 segment(s)

✔ 🧠 Analyzing best moments with AI…
✅ 3 clip(s) detected

✂  Exporting 3 clip(s)...
  Exporting  ▓▓▓▓▓░░░░░ 100% | clip 3/3

╔══════════════════════════════════╗
║        📊 Analysis Summary       ║
╠══════════════════════════════════╣
║ 📹 Duration         18m32s       ║
║ 📝 Segments         142          ║
║ 🎯 Clips            3            ║
║ ⏱  Total clip time  02:45       ║
║ 🪟 Windows analyzed  1           ║
║ 💾 Output           output/…     ║
║ 🕐 Processing time  42s          ║
╚══════════════════════════════════╝

✅ 3 clip(s) exported:
  • clip-001.mp4
  • clip-002.mp4
  • clip-003.mp4

⏱  Total time: 42.3s
```

---

## 🐳 Docker

A forma mais simples de rodar com todas as dependências já configuradas:

```bash
# 1. Crie as pastas necessárias
mkdir -p inputs output models

# 2. Baixe o modelo Whisper
wget https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin -P ./models

# 3. Suba o container
docker-compose up -d --build

# 4. Execute
docker-compose run --rm worker npm run cli -- cut ./inputs/seu-video.mp4 --karaoke
```

### Filas e workers dedicados

O RabbitMQ separa as tarefas por tipo:

| Tipo | Fila padrão |
| --- | --- |
| Download | `tikclipper_tasks.download` |
| Corte | `tikclipper_tasks.cut` |
| Renderização | `tikclipper_tasks.render` |

Cada fila principal também tem uma fila de mensagens não processadas (DLQ), com o sufixo `.dlq`. A fila geral `tikclipper_tasks` também é criada e escutada pelo worker padrão, mas os tipos suportados são enviados para as filas específicas acima. Para isolar os tipos de tarefa, inicie workers dedicados com `WORKER_QUEUES`.

Por exemplo, para subir um worker por tipo usando Docker Compose:

```bash
# Suba somente os serviços de infraestrutura, sem o worker padrão
docker-compose up -d rabbitmq redis
docker-compose build worker

# Inicie um worker dedicado para cada fila
docker-compose run --rm -d -e WORKER_QUEUES=tikclipper_tasks.download worker
docker-compose run --rm -d -e WORKER_QUEUES=tikclipper_tasks.cut worker
docker-compose run --rm -d -e WORKER_QUEUES=tikclipper_tasks.render worker
```

Se o worker padrão já estiver rodando, pare-o antes para que ele não continue consumindo todas as filas:

```bash
docker-compose stop worker
```

É possível iniciar mais de um worker para a mesma fila para aumentar a capacidade daquele tipo de tarefa. `WORKER_QUEUES` aceita vários nomes separados por vírgula. Sem essa variável, o worker escuta todas as filas configuradas.

---

## 🔑 Variáveis de Ambiente

Crie um arquivo `.env` na raiz do projeto:

```env
OPEN_ROUTE=sua_chave_openrouter      # IA para scoring dos melhores momentos
WHISPER_CPP_PATH=../whisper.cpp      # Caminho para o whisper.cpp
WHISPER_MODEL=models/ggml-base.bin  # Modelo GGML a usar
OUTPUT_DIR=./output                  # Diretório de saída dos clips
RABBITMQ_URL=amqp://localhost:5672   # Conexão com o RabbitMQ
QUEUE_NAME=tikclipper_tasks          # Fila padrão
QUEUE_DOWNLOAD=tikclipper_tasks.download
QUEUE_CUT=tikclipper_tasks.cut
QUEUE_RENDER=tikclipper_tasks.render
# Opcional: limita o worker às filas listadas (separadas por vírgula)
# WORKER_QUEUES=tikclipper_tasks.cut
```

---

## 📁 Estrutura do Projeto

```
src/
├── cli/
│   ├── index.ts                # Entry point (Commander + banner)
│   ├── commands/
│   │   ├── analyze.command.ts  # Transcrição + scoring
│   │   ├── cut.command.ts      # Pipeline completo
│   │   ├── render.command.ts   # Exportar de clips.json
│   │   └── stats.command.ts    # Estatísticas
│   └── utils/
│       ├── ui.ts               # Banner, spinners, tabelas, métricas
│       └── table.ts            # Renderizador ASCII box
├── config/                     # Configurações padrão
├── pipeline/                   # Orquestrador do fluxo
├── services/                   # Vídeo, transcrição, detecção, export, upload
└── types/                      # Tipos TypeScript
```

---

## 📋 Roadmap

- [x] Transcrição local com **whisper.cpp**
- [x] Scoring com **IA** para detectar melhores momentos
- [x] **Legendas karaoke** (word-by-word)
- [x] CLI com subcomandos, spinners e barras de progresso por clip
- [x] Upload automático para **TikTok** via Puppeteer
- [x] Flags `--debug` e `--quiet` para controle de verbosidade
- [x] Métricas de análise no resumo final
- [x] Download automatique de vídeos do youtube
- [x] Fila de processamento com **rabbitmq**

---

## 📄 Licença

[Mozilla Public License 2.0](LICENSE)
