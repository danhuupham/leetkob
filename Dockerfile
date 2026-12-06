FROM node:22.13.0-bookworm-slim AS builder

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.build.json vite.config.ts ./
COPY src ./src
COPY frontend ./frontend
RUN npm run build

FROM node:22.13.0-bookworm-slim

ARG APP_COMMIT=dev
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/public ./public
COPY migrations ./migrations

RUN mkdir -p /data && chown node:node /data
USER node

ENV NODE_ENV=production
ENV APP_COMMIT=$APP_COMMIT
EXPOSE 3007
CMD ["sh", "-c", "node dist/cli/migrate.js && node dist/server.js"]
