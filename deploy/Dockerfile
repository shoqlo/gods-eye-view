# Wildfire Watch, built once and run anywhere. From the repository root:
#
#   docker build -f deploy/Dockerfile -t wildfire-watch .
#
# `deploy/wildfire.sh` does this for you. The Dockerfile in the repository root
# is something else: a development server over a live checkout.
#
# The newest Node 24 when this was last tried out, pinned by digest. Raise both
# lines together when there is a security release.
FROM node:24.24.0-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS build
WORKDIR /app
ENV PUPPETEER_SKIP_DOWNLOAD=1
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# The build needs about 2 GB of memory. What only the tests use is left behind.
RUN npm run build \
  && npm uninstall --no-save --no-audit --no-fund \
    puppeteer happy-dom @happy-dom/global-registrator @vue/test-utils prettier sharp \
  && rm -rf docs \
  && find src server scripts build -name '*.test.mjs' -delete

FROM node:24.24.0-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
WORKDIR /app
# The program belongs to root and is not writable by the user it runs as. What
# it keeps goes to /data: the logins and the daily fire tables (back these up),
# and the cache (no need).
COPY --from=build /app /app
RUN mkdir -p /data/accounts /data/archive /data/cache \
  && chown -R node:node /data \
  && ln -s /data/cache .gev-cache
USER node
ENV NODE_ENV=production PORT=4173 \
  WILDFIRE_DATA_DIR=/data/accounts WILDFIRE_ARCHIVE_DIR=/data/archive
VOLUME /data
EXPOSE 4173
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --start-interval=2s --retries=4 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then((r)=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "deploy/start.mjs"]
