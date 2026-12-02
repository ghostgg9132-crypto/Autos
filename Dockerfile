FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && mkdir -p /var/lib/flota && chown node:node /var/lib/flota
COPY server.js ./
COPY src ./src
COPY public ./public
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0 DB_PATH=/var/lib/flota/flota.db TZ=America/Santiago
USER node
EXPOSE 3000
CMD ["node","server.js"]
