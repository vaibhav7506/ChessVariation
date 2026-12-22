FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/engine/package.json packages/engine/tsconfig.json packages/engine/tsconfig.build.json ./packages/engine/
COPY apps/server/package.json apps/server/tsconfig.json apps/server/tsconfig.build.json ./apps/server/

RUN npm ci --workspace=@hidden-queen/engine --workspace=@hidden-queen/server

COPY packages/engine/src ./packages/engine/src
COPY apps/server/src ./apps/server/src

RUN npm run build -w @hidden-queen/engine && npm run build -w @hidden-queen/server

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8787

COPY package.json package-lock.json ./
COPY packages/engine/package.json ./packages/engine/
COPY apps/server/package.json ./apps/server/

RUN npm ci --omit=dev --workspace=@hidden-queen/engine --workspace=@hidden-queen/server

COPY --from=builder /app/packages/engine/dist ./packages/engine/dist
COPY --from=builder /app/apps/server/dist ./apps/server/dist

EXPOSE 8787
CMD ["node", "apps/server/dist/server.js"]
