# Build context: repository root (npm workspaces share one lockfile).
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app

COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace apps/api --include-workspace-root=false --ignore-scripts \
  && npm rebuild bcrypt

COPY apps/api apps/api
WORKDIR /app/apps/api
RUN npx prisma generate && npx tsc

ENV NODE_ENV=production
EXPOSE 4000
# Apply pending migrations, then serve.
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/local.js"]
