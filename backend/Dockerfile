# Annumica backend — development image.
#
# IMPORTANT: build context MUST be the monorepo root (not `backend/`)
# so the npm workspace can resolve `@annumica/shared`. The matching
# `docker-compose.yml` sets `context: ..` to comply.
FROM node:20-alpine

WORKDIR /app

# Copy manifests first for cache-friendly install. The frontend manifest
# is included so npm-workspaces can build the dependency graph; actual
# frontend sources are excluded (they ship in their own image).
COPY package.json package-lock.json ./
COPY shared/package.json ./shared/
COPY backend/package.json ./backend/
COPY frontend/package.json ./frontend/

RUN npm install --no-audit --no-fund

# Bring in source code.
COPY shared ./shared
COPY backend ./backend

WORKDIR /app/backend
EXPOSE 4001
CMD ["npm", "run", "dev"]
