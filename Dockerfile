# Built on Fly's builders by `fly deploy`; no Docker needed locally.
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
# src holds the build's own configs: src/tsconfig.build.json and src/web/vite.config.ts.
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production
# `fly deploy --ha=false --build-arg GIT_COMMIT=$(git rev-parse --short HEAD)`; /api/health shows it.
ARG GIT_COMMIT=dev
ENV GIT_COMMIT=$GIT_COMMIT
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
# Migrations for the release command (dist/migrate.js reads ../drizzle).
COPY drizzle ./drizzle
# The pilot pack's sample conversations (no names, no phones) for `node dist/simulate.js`.
COPY test/fixtures/sample_conversations.jsonl ./test/fixtures/
EXPOSE 8080
# Node directly, not npm, so SIGTERM reaches the process.
CMD ["node", "dist/server/main.js"]
