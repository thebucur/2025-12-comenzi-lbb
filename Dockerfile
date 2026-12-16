# Use Node 20 Bookworm - includes libatomic1, avoids Railpack apt step that can OOM (exit 137)
FROM node:20-bookworm-slim

RUN apt-get update -y && apt-get install -y openssl && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copy backend package files
COPY backend/package.json backend/package-lock.json* ./

# Install all deps (need devDeps for build), then prune after build
ENV SKIP_SUPABASE_POSTINSTALL=1
RUN npm ci || npm install

# Copy Prisma schema and generate client
COPY backend/prisma ./prisma
RUN npx prisma generate --schema=./prisma/schema.prisma

# Copy source and build
COPY backend/tsconfig.json ./
COPY backend/src ./src
COPY backend/scripts ./scripts
RUN npx tsc && npm prune --production

# Enforce the production checks before applying migrations and starting the API.
ENV NODE_ENV=production
CMD ["sh", "-c", "node scripts/wait-for-db.js && node scripts/deploy-db.js && node dist/server.js"]
