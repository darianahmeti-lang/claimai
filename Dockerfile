# syntax=docker/dockerfile:1

# ---- deps ------------------------------------------------------------------
FROM node:22-alpine AS deps
WORKDIR /app
RUN apk add --no-cache libc6-compat
COPY package.json package-lock.json ./
# `npm ci` runs the `postinstall` script (`prisma generate`), which needs
# the schema file present — copy it in before installing rather than after.
COPY prisma ./prisma
RUN npm ci

# ---- build -------------------------------------------------------------------
FROM node:22-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
# Build-time env is intentionally minimal/dummy — real secrets are injected
# at runtime only. See docs/DEPLOYMENT.md.
ENV DATABASE_URL="postgresql://user:pass@localhost:5432/build?schema=public"
ENV REDIS_URL="redis://localhost:6379"
ENV SESSION_SECRET="build-time-placeholder-not-used-at-runtime-000000"
ENV CSRF_SECRET="build-time-placeholder-not-used-at-runtime-0000000"
RUN npx prisma generate
RUN npm run build

# ---- runtime -----------------------------------------------------------------
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 claimai

COPY --from=builder /app/public ./public
COPY --from=builder --chown=claimai:nodejs /app/.next/standalone ./
COPY --from=builder --chown=claimai:nodejs /app/.next/static ./.next/static
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/node_modules/@prisma ./node_modules/@prisma

USER claimai
EXPOSE 3000
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1

CMD ["node", "server.js"]

# ---- worker ------------------------------------------------------------------
# Separate image for the background worker (spec §48, §124): needs the full
# TypeScript source + all dependencies (tsx, bullmq, prisma) rather than the
# Next.js standalone output, so it is built from its own stage.
FROM node:22-alpine AS worker
WORKDIR /app
RUN apk add --no-cache libc6-compat
RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 claimai
COPY package.json package-lock.json ./
# Same reason as the deps stage above: postinstall needs the schema present.
COPY prisma ./prisma
RUN npm ci
COPY . .
RUN npx prisma generate
USER claimai
CMD ["npx", "tsx", "scripts/worker.ts"]
