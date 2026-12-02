# Production Dockerfile for NEXORA YouTube Studio (Persistent Backend + FFmpeg + Built Frontend)
# Compatible with Railway, Render, Fly.io, Google Cloud Run, or self-hosted Docker.
FROM node:22-bookworm-slim

# Install FFmpeg (required for real MP4 video rendering & ffprobe QC) and CA certificates
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    ca-certificates \
    curl \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install dependencies first for optimal Docker layer caching
COPY package.json package-lock.json* bun.lock* ./
RUN npm install --no-audit --no-fund

# Copy application source and build production Vite frontend bundle
COPY . .
RUN npm run build

# Create durable persistent data directory (mount a persistent host/cloud volume at /data/nexora)
RUN mkdir -p /data/nexora/media && chmod 700 /data/nexora /data/nexora/media

ENV NODE_ENV=production
ENV PORT=3000
ENV NEXORA_DATA_DIR=/data/nexora

VOLUME ["/data/nexora"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://127.0.0.1:3000/api/health || exit 1

CMD ["npm", "start"]
