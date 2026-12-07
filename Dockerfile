# Node 24 : SQLite intégré (node:sqlite) disponible sans option
FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json ./
COPY server.js ./
COPY public ./public
# Les données (base + pièces jointes) vont dans le volume Railway monté sur /data
ENV DATA_DIR=/data
EXPOSE 3000
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
