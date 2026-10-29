ARG NODE_IMAGE=node:22.23.4-trixie-slim@sha256:8eb619e402eaede1748a3c8173bffab391592812e85136452f781741c7242ddf
ARG RUNTIME_IMAGE=gcr.io/distroless/cc-debian13:nonroot@sha256:3ee00291cf386ec52a552e6a858d555debd74776eb4bfa53fa3df2cd6677515e

FROM ${NODE_IMAGE} AS dependencies
ARG NPM_CONFIG_REGISTRY
ARG NPM_CONFIG_REPLACE_REGISTRY_HOST
ARG HTTP_PROXY
ARG HTTPS_PROXY
ARG NO_PROXY
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm,sharing=locked \
    --mount=type=secret,id=proxy_ca,required=false \
    set -eu; \
    if [ -s /run/secrets/proxy_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/proxy_ca; fi; \
    npm install --global npm@11.9.0 --no-audit --no-fund; \
    npm ci --no-audit --no-fund --fetch-retries=5 --fetch-retry-mintimeout=1000 --fetch-retry-maxtimeout=10000 --maxsockets=4

FROM dependencies AS build
COPY . .
RUN npm run build && node --import tsx scripts/prepare-pilot-standalone.ts

FROM ${RUNTIME_IMAGE} AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PILOT_DEPLOYMENT=true \
    TSX_DISABLE_CACHE=1 \
    NEXT_TELEMETRY_DISABLED=1 \
    HOME=/tmp \
    HOSTNAME=0.0.0.0 \
    PORT=4317
COPY --from=dependencies /usr/local/LICENSE /usr/local/share/licenses/node/LICENSE
COPY --from=dependencies /usr/local/bin/node /usr/local/bin/node
COPY --from=build --chown=10001:10001 /app/.next/standalone ./
COPY --from=build --chown=10001:10001 /app/.next/static ./.next/static
COPY --from=build --chown=10001:10001 /app/public ./public
USER 10001:10001
EXPOSE 4317
CMD ["node", "server.js"]
