# syntax=docker/dockerfile:1
# Chronostur v1.0 · imagen de la API (sirve también el frontend estático)
# Contexto de construcción: raíz del proyecto (contiene backend/ y frontend/)

# ---- Etapa 1: dependencias de producción (herramientas de compilación solo aquí) ----
FROM node:20-bookworm-slim AS deps
WORKDIR /app/backend
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
COPY backend/package*.json ./
# Con package-lock.json (recomendado, versionado en Git) la instalación es reproducible
RUN if [ -f package-lock.json ]; then npm ci --omit=dev; else npm install --omit=dev; fi

# ---- Etapa 2: imagen final, mínima y sin privilegios de root ----
FROM node:20-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app/backend/node_modules ./backend/node_modules
COPY backend ./backend
COPY frontend ./frontend
RUN chown -R node:node /app
USER node
WORKDIR /app/backend
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "src/server.js"]
