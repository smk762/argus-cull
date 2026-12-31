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
# Every interface of the container. start:container fails closed without CULL_PASSWORD unless
# CULL_ALLOW_UNAUTHENTICATED=1 is passed (for `-p 127.0.0.1:3000:3000`); compose's publish check sets it on loopback.
CMD ["npm", "run", "start:container"]
