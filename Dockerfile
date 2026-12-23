# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci
COPY server server
COPY web web
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
ARG VERSION=0.1.0-dev
LABEL org.opencontainers.image.title="Filamentry" \
      org.opencontainers.image.description="Self-hosted filament inventory for 3D printing" \
      org.opencontainers.image.source="https://github.com/DaveRutten/Filamentry" \
      org.opencontainers.image.licenses="AGPL-3.0-only" \
      org.opencontainers.image.version="${VERSION}"
ENV NODE_ENV=production \
    PORT=8484 \
    HOST=0.0.0.0 \
    DATA_DIR=/data \
    KEY_DIR=/keys
WORKDIR /app
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/package.json package.json
COPY --from=build /app/server/package.json server/package.json
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/server/drizzle server/drizzle
COPY --from=build /app/server/catalog server/catalog
COPY --from=build /app/web/dist web/dist
# Writable for any uid (Unraid runs it as `--user 99:100`), with the sticky bit so one user
# cannot delete or replace another user's files, such as master.key. Bind mounts keep the host's permissions.
RUN mkdir -p /data /keys && chmod 1777 /data /keys
USER node
EXPOSE 8484
VOLUME ["/data", "/keys"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||8484)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "server/dist/index.js"]
