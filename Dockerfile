# Production container for Dera Shanwari Super App (Express API + Optional Static Frontend)
FROM node:22-slim AS builder

WORKDIR /app

# Install dependencies strictly from package-lock.json
COPY package.json package-lock.json ./
RUN npm ci

# Copy application source and build Vite frontend
COPY . .
ARG VITE_APP_MODE=dual
ARG VITE_API_BASE_URL=""
ARG VITE_FIREBASE_VAPID_KEY=""
ARG VITE_GOOGLE_MAPS_API_KEY=""
ENV VITE_APP_MODE=${VITE_APP_MODE}
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}
ENV VITE_FIREBASE_VAPID_KEY=${VITE_FIREBASE_VAPID_KEY}
ENV VITE_GOOGLE_MAPS_API_KEY=${VITE_GOOGLE_MAPS_API_KEY}

RUN npm run build

FROM node:22-slim AS runner

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000

COPY package.json package-lock.json ./
RUN npm ci

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/server.ts ./server.ts
COPY --from=builder /app/server ./server
COPY --from=builder /app/src ./src
COPY --from=builder /app/public ./public
COPY --from=builder /app/tsconfig.json ./tsconfig.json
COPY --from=builder /app/firebase-applet-config.json ./firebase-applet-config.json

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["npx", "tsx", "server.ts"]
