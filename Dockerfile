FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY public ./public
COPY server ./server
RUN mkdir data && chown node data
USER node
ENV HOST=0.0.0.0
EXPOSE 4300
CMD ["node", "--disable-warning=ExperimentalWarning", "server/index.js"]
