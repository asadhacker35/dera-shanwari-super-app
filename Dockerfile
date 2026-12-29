# Dera Shanwari always-on backend (server.ts) + built frontend (dist/)
# render.yaml aur DEPLOYMENT.md isi file ko point karte hain.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
COPY package.json package-lock.json ./
# tsx devDependency hai lekin server.ts chalane ke liye runtime par lazmi hai,
# is liye build stage ke node_modules hi lete hain (omit=dev se tsx ur jayega).
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY server.ts ./
COPY server ./server
COPY src ./src
COPY firebase.json firestore.rules firestore.indexes.json ./
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD wget -qO- "http://127.0.0.1:${PORT}/health" || exit 1
CMD ["npx", "tsx", "server.ts"]
