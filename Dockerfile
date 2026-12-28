# ── Stage 0: ffmpeg estático ───────────────────────────────────────────────────
FROM mwader/static-ffmpeg:7.1 AS ffmpeg

# ── Stage 1: prod deps ─────────────────────────────────────────────────────────
FROM node:20-slim AS deps

RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev

# ── Stage 2: build (com devDependencies) ───────────────────────────────────────
FROM node:20-slim AS build

WORKDIR /app
COPY package*.json ./
RUN YOUTUBE_DL_SKIP_PYTHON_CHECK=1 npm ci
COPY tsconfig*.json ./
COPY src ./src
RUN npm run build

# ── Stage 3: runtime ───────────────────────────────────────────────────────────
FROM node:20-slim AS runtime

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    python3 \
    libnss3 \
    libxss1 \
    libasound2 \
    libatk-bridge2.0-0 \
    libgtk-3-0 \
    libdrm2 \
    libgbm1 \
    libgomp1 \
    && rm -rf /var/lib/apt/lists/*

COPY --from=ffmpeg /ffmpeg /ffprobe /usr/local/bin/

ADD --chmod=755 https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp /usr/local/bin/yt-dlp
ENV YTDLP_PATH=/usr/local/bin/yt-dlp

WORKDIR /app
RUN mkdir -p /app/output /app/videos /app/inputs \
    && chown -R node:node /app

COPY --from=deps  --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package*.json ./

USER node
CMD ["node", "dist/worker.js"]