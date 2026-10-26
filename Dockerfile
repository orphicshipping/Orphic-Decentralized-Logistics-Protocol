# syntax=docker/dockerfile:1.7
ARG NODE_IMAGE=node:22.23.4-bookworm-slim

FROM ${NODE_IMAGE} AS dependencies
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN --mount=type=cache,id=pilot-npm-dev-v2,target=/root/.npm,sharing=locked --mount=type=secret,id=proxy_ca,required=false \
    set -eu; added=0; \
    if [ -s /run/secrets/proxy_ca ]; then cp /run/secrets/proxy_ca /usr/local/share/ca-certificates/pilot-build-proxy.crt; update-ca-certificates >/dev/null; export NODE_EXTRA_CA_CERTS=/run/secrets/proxy_ca; added=1; fi; \
    npm ci; \
    if [ "$added" = 1 ]; then rm -f /usr/local/share/ca-certificates/pilot-build-proxy.crt; update-ca-certificates --fresh >/dev/null; fi

FROM dependencies AS build
COPY . .
RUN npm run build

FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=4317
RUN groupadd --system --gid 10001 app && useradd --system --uid 10001 --gid app app
COPY --from=build --chown=app:app /app/.next/standalone ./
COPY --from=build --chown=app:app /app/.next/static ./.next/static
COPY --from=build --chown=app:app /app/public ./public
USER app
EXPOSE 4317
CMD ["node", "server.js"]
