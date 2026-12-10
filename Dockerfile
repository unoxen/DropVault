# syntax=docker/dockerfile:1

FROM node:24-alpine AS base
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
ENV COREPACK_HOME=/usr/local/share/corepack
RUN corepack enable
WORKDIR /app

FROM base AS builder
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/payments-mock/package.json apps/payments-mock/
COPY apps/web/package.json apps/web/
COPY tests/proof/package.json tests/proof/

RUN corepack prepare --activate
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile

COPY packages/shared packages/shared
COPY apps/api apps/api
COPY apps/payments-mock apps/payments-mock
COPY apps/web apps/web
COPY tests/proof tests/proof
COPY db db

RUN pnpm -r build

# Local/demo image: keeps devDependencies so the same image can run Vitest proof tests.
# That trade-off was chosen for build speed and simplicity, not hardened production sizing.
FROM base AS runtime
ENV NODE_ENV=production
WORKDIR /app

COPY --from=builder --chown=node:node /usr/local/share/corepack /usr/local/share/corepack
COPY --from=builder --chown=node:node /app/package.json /app/pnpm-workspace.yaml /app/tsconfig.base.json ./
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/packages/shared/package.json ./packages/shared/
COPY --from=builder --chown=node:node /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder --chown=node:node /app/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=builder --chown=node:node /app/apps/api/package.json ./apps/api/
COPY --from=builder --chown=node:node /app/apps/api/dist ./apps/api/dist
COPY --from=builder --chown=node:node /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=builder --chown=node:node /app/apps/payments-mock/package.json ./apps/payments-mock/
COPY --from=builder --chown=node:node /app/apps/payments-mock/dist ./apps/payments-mock/dist
COPY --from=builder --chown=node:node /app/apps/payments-mock/node_modules ./apps/payments-mock/node_modules
COPY --from=builder --chown=node:node /app/apps/web/dist ./public
COPY --from=builder --chown=node:node /app/tests/proof ./tests/proof
COPY --from=builder --chown=node:node /app/db ./db

USER node
CMD ["node", "--enable-source-maps", "apps/api/dist/main.js"]
