ARG NODE_IMAGE=node:24.12.0-alpine
ARG NGINX_IMAGE=nginxinc/nginx-unprivileged:1.29-alpine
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
ENV VITE_TWIN_PROVIDER=${VITE_TWIN_PROVIDER} \
    VITE_PLATFORM_TWIN_URL=${VITE_PLATFORM_TWIN_URL} \
    VITE_TWIN_TENANT_ID=${VITE_TWIN_TENANT_ID} \
    VITE_TWIN_PROJECTION_ID=${VITE_TWIN_PROJECTION_ID}
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm,sharing=locked \
    --mount=type=secret,id=proxy_ca,required=false \
    set -eu; \
    if [ -s /run/secrets/proxy_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/proxy_ca; fi; \
    npm ci --no-audit --no-fund --prefer-offline --fetch-retries=5 --fetch-retry-mintimeout=1000 --fetch-retry-maxtimeout=10000 --maxsockets=4
COPY index.html tsconfig.json vite.config.ts ./
COPY public ./public
COPY src ./src
RUN npm run build

FROM ${NGINX_IMAGE}
COPY deploy/twin/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
USER 101
EXPOSE 8080
