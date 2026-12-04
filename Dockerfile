# MCPtoAPI self-host image: one Node 26 process, SQLite by default, non-root.
FROM oven/bun:1.4.5-alpine AS deps
WORKDIR /app
COPY package.json bun.lock bunfig.toml turbo.json ./
COPY packages ./packages
COPY apps/server ./apps/server
RUN bun install --frozen-lockfile --production --ignore-scripts --linker hoisted

FROM node:26-alpine
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    MCPTOAPI_SQLITE=/data/mcptoapi.sqlite
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY packages ./packages
COPY apps/server ./apps/server
RUN mkdir -p /data && chown -R node:node /data
USER node
EXPOSE 3000
ENTRYPOINT ["node", "apps/server/src/main.ts"]
