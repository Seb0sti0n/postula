# One file, two images: `--target api` and `--target web`. docker-compose.prod.yml builds both.
FROM node:22-bookworm-slim AS base
RUN npm install -g pnpm@12.18.0
WORKDIR /app

FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile
COPY . .
# Next bakes its /api rewrite into the server at build time, so the API's address is a build argument.
ARG API_URL=http://api:3000
RUN pnpm --filter api build && API_URL=$API_URL pnpm --filter web build

FROM base AS api-deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile --prod --filter api

FROM node:22-bookworm-slim AS api
ENV NODE_ENV=production
WORKDIR /app
COPY --from=api-deps /app/node_modules node_modules
COPY --from=api-deps /app/apps/api/node_modules apps/api/node_modules
COPY --from=build /app/apps/api/dist apps/api/dist
COPY apps/api/package.json apps/api/
COPY apps/api/drizzle apps/api/drizzle
WORKDIR /app/apps/api
USER node
EXPOSE 3000
# Migrations are idempotent, so every start brings the database up to date first.
CMD ["sh", "-c", "node dist/cli/migrate.js && exec node dist/main.js"]

FROM node:22-bookworm-slim AS web
ENV NODE_ENV=production PORT=3001 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build /app/apps/web/.next/standalone ./
COPY --from=build /app/apps/web/.next/static apps/web/.next/static
USER node
EXPOSE 3001
CMD ["node", "apps/web/server.js"]
