# Annumica frontend — development image (Vite dev server).
#
# IMPORTANT: build context MUST be the monorepo root (not `frontend/`)
# so the npm workspace can resolve `@annumica/shared`. The matching
# `docker-compose.yml` sets `context: ..` to comply.
FROM node:20-alpine

WORKDIR /app

# Copy manifests first for cache-friendly install.
COPY package.json package-lock.json ./
COPY shared/package.json ./shared/
COPY backend/package.json ./backend/
COPY frontend/package.json ./frontend/

RUN npm install --no-audit --no-fund

# Bring in source code.
COPY shared ./shared
COPY frontend ./frontend

WORKDIR /app/frontend
# 3001 matches the redirect URI registered in
# `auth/keycloak/realm-export.json`.
EXPOSE 3001
CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0", "--port", "3001"]
