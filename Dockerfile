FROM node:22-alpine AS build
WORKDIR /app
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ .
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app ./
# The image's own node user: the app files stay root-owned and read-only to it. It writes only
# the labels bind mount (/labels). Compose may run it as another uid (CULL_UID, see README).
USER node
EXPOSE 3000
# Every interface of the container. Compose publishes it on loopback and refuses an open port with no password; a plain
# `docker run -p 3000:3000` checks nothing, so give it CULL_PASSWORD or `-p 127.0.0.1:3000:3000`.
CMD ["npm", "run", "start:container"]
