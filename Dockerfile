# Hisho — container image for hosting the public demo (or a password-protected instance).
# Build:  docker build -t hisho .
# Demo:   docker run -p 8080:8080 hisho                       (DEMO_MODE=true is the default here)
# Real:   docker run -p 8080:8080 -e DEMO_MODE=false -e ADMIN_PASSWORD=... -e SECRETARY_DATA=/data/secretary.json -v hisho-data:/data hisho
FROM node:20-alpine

ENV NODE_ENV=production \
    PORT=8080 \
    DEMO_MODE=true

WORKDIR /app

# Production dependencies only (the Tauri CLI and pkg are dev-only).
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY *.js ./
COPY llm ./llm
COPY demo ./demo
COPY public ./public

# Don't run as root. /data is where a real (non-demo) instance keeps secretary.json.
RUN mkdir -p /data && chown -R node:node /app /data
USER node

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s \
  CMD wget -qO- "http://127.0.0.1:${PORT}/health" >/dev/null || exit 1

CMD ["node", "index.js"]
