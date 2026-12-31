FROM node:24-bookworm-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY server.js ./
COPY public ./public
COPY scripts ./scripts

ENV NODE_ENV=production \
    DATA_DIR=/data \
    UPLOAD_DIR=/data/uploads

EXPOSE 3000

CMD ["node", "server.js"]
