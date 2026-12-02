FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build \
    && npm prune --omit=dev --no-audit --no-fund

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
# Optional own-server CPU MP4 path; remains disabled unless ZERO_CPU_MP4_EXPORT=1.
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*
RUN npm install --global --no-audit --no-fund @opencode/cli@2.4.2
ENV NODE_ENV=production PORT=3000
COPY --from=build --chown=node:node /app ./
RUN mkdir -p /app/data /app/exports/zips \
    && chown -R node:node /app/data /app/exports \
    && chown node:node /app
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/live').then(r => { if (!r.ok) process.exit(1); }).catch(() => process.exit(1))"]
CMD ["npm", "start"]
