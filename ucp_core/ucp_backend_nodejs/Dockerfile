FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production PORT=3000

COPY package.json tsconfig.json ./
RUN npm install

COPY server.ts mcp_server.ts ./

USER node
EXPOSE 3000
CMD ["npx", "tsx", "server.ts"]
