FROM node:20-alpine AS builder
WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=optional

COPY tsconfig.json ./
COPY src ./src
COPY Database ./Database
COPY docs ./docs
RUN npm run build

FROM node:20-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev --omit=optional

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/Database ./Database
COPY --from=builder /app/docs ./docs

EXPOSE 3000
CMD ["node", "dist/server.js"]
