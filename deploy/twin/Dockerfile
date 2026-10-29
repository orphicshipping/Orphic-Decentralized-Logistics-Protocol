ARG NODE_IMAGE=node:24.12.0-alpine@sha256:c921b97d4b74f51744057454b306b418cf693865e73b8100559189605f6955b8
ARG NGINX_IMAGE=nginxinc/nginx-unprivileged:1.30.6-alpine-slim@sha256:5d8bb9437d74a600ec5dbf90c035451c724dc33eac8d3a71078f6f8612c345f6
FROM ${NODE_IMAGE} AS build
WORKDIR /app
ARG NPM_CONFIG_REGISTRY=https://registry.npmjs.org/
ARG NPM_CONFIG_REPLACE_REGISTRY_HOST=never
ARG HTTP_PROXY
ARG HTTPS_PROXY
ARG NO_PROXY
ARG http_proxy
ARG https_proxy
ARG no_proxy
ARG VITE_TWIN_PROVIDER=platform
ARG VITE_PLATFORM_TWIN_URL=/api/pilot/twin
ARG VITE_TWIN_TENANT_ID
ARG VITE_TWIN_PROJECTION_ID=current
ARG VITE_TWIN_SESSION_MODE=gateway-session
ENV VITE_TWIN_PROVIDER=${VITE_TWIN_PROVIDER} \
    VITE_PLATFORM_TWIN_URL=${VITE_PLATFORM_TWIN_URL} \
    VITE_TWIN_TENANT_ID=${VITE_TWIN_TENANT_ID} \
    VITE_TWIN_PROJECTION_ID=${VITE_TWIN_PROJECTION_ID} \
    VITE_TWIN_SESSION_MODE=${VITE_TWIN_SESSION_MODE}
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm,sharing=locked \
    --mount=type=secret,id=proxy_ca,required=false \
    set -eu; \
    if [ -s /run/secrets/proxy_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/proxy_ca; fi; \
    npm ci --no-audit --no-fund --prefer-offline --fetch-retries=5 --fetch-retry-mintimeout=1000 --fetch-retry-maxtimeout=10000 --maxsockets=4
COPY index.html twin.html scene.html industrial.html instrument-workbench.html scene-models.json tsconfig.json vite.config.ts ./
COPY scripts ./scripts
COPY tests ./tests
# Boundary tests validate the same deployment files shipped in the final image.
COPY deploy/twin/nginx.conf deploy/twin/instrument-api.inc ./deploy/twin/
COPY platform/industrial-data-platform/deploy/pilot/compose.yml ./platform/industrial-data-platform/deploy/pilot/compose.yml
COPY ["platform/industrial-data-platform/src/app/api/[[]...path]/route.ts", "./platform/industrial-data-platform/src/app/api/[...path]/route.ts"]
COPY platform/industrial-data-platform/src/foundation/fixture-policy.ts ./platform/industrial-data-platform/src/foundation/fixture-policy.ts
COPY public ./public
COPY src ./src
# Node's built-in fetch uses the inherited build proxy and the same verified
# certificate roots as dependency installation. Pinned GLB bytes are checked by
# the existing installer before any scene assets enter the distributable.
RUN --mount=type=secret,id=proxy_ca,required=false \
    set -eu; \
    if [ -s /run/secrets/proxy_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/proxy_ca; fi; \
    export NODE_USE_ENV_PROXY=1; \
    npm run scene:assets; \
    npm run build

FROM ${NGINX_IMAGE}
USER root
COPY --chmod=644 deploy/twin/nginx.conf /etc/nginx/conf.d/default.conf
COPY --chmod=644 deploy/twin/instrument-api.inc /etc/nginx/instrument-api.inc
COPY --from=build --chown=101:101 /app/dist /usr/share/nginx/html
RUN chmod -R a=rX /usr/share/nginx/html
USER 101
EXPOSE 8080
