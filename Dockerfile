# Cloud Run backend image for orgasm (Node 26 LTS runs TypeScript natively).
FROM node:26-slim

WORKDIR /app
ENV NODE_ENV=production

COPY backend-gcp/package.json backend-gcp/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts

COPY backend-gcp/src ./src

USER node
EXPOSE 8080

CMD ["node", "src/gcp/main.ts"]
