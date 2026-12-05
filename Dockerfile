FROM node:24-alpine
WORKDIR /app
# No dependencies: Node 24 runs the TypeScript sources directly. package.json sets "type": "module".
COPY package.json ./
COPY src/catalog.ts src/bundled-catalog.ts src/
COPY server/app.ts server/index.ts server/
ARG GIT_COMMIT=unknown
ENV GIT_COMMIT=$GIT_COMMIT PORT=8080 NODE_ENV=production
USER node
EXPOSE 8080
CMD ["node", "server/index.ts"]
