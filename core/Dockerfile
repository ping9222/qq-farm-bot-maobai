FROM node:20-alpine AS builder

WORKDIR /app
RUN corepack enable
RUN apk add --no-cache python3 make g++

COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY core/package.json ./core/
COPY web/package.json ./web/

RUN pnpm config set registry https://registry.npmjs.org/ \
    && pnpm install --frozen-lockfile

COPY core ./core
COPY web ./web
COPY scripts ./scripts
RUN pnpm build:web

FROM node:20-alpine AS prod-deps

WORKDIR /app
RUN corepack enable
RUN apk add --no-cache python3 make g++

COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY core/package.json ./core/
COPY web/package.json ./web/

RUN pnpm config set registry https://registry.npmjs.org/ \
    && pnpm -C core install --prod --frozen-lockfile

FROM node:20-alpine AS runner

WORKDIR /app/core

ENV NODE_ENV=production
ENV TZ=Asia/Shanghai

RUN apk add --no-cache libstdc++ tzdata \
    && cp /usr/share/zoneinfo/Asia/Shanghai /etc/localtime \
    && echo "Asia/Shanghai" > /etc/timezone \
    && apk del tzdata

COPY --from=prod-deps /app/node_modules ../node_modules/
COPY --from=prod-deps /app/core/node_modules ./node_modules/
COPY --from=prod-deps /app/package.json ../package.json

COPY --from=builder /app/core ./
COPY --from=builder /app/web/dist ../web/dist
COPY --from=builder /app/scripts ../scripts

RUN node ../scripts/materialize-game-image-aliases.cjs

RUN mkdir -p data/logs && chmod -R 755 data

VOLUME ["/app/core/data"]
EXPOSE 3007

HEALTHCHECK --interval=30s --timeout=10s --start-period=20s --retries=3 \
    CMD wget -q --spider http://127.0.0.1:3007/api/health || exit 1

CMD ["node", "client.js"]
