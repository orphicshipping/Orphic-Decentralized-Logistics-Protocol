# Source context: platform/industrial-data-platform.
# No package installation, floating toolchain, or runtime source download.
ARG GO_IMAGE=docker.io/library/golang:1.26.10-trixie@sha256:e18951cff6896c16909458a8e0cbd52364a347826ff1f5b86d095fe0670d52e7
ARG RUNTIME_IMAGE=gcr.io/distroless/cc-debian13:nonroot@sha256:3ee00291cf386ec52a552e6a858d555debd74776eb4bfa53fa3df2cd6677515e

FROM ${RUNTIME_IMAGE} AS runtime-base

FROM scratch AS gateway-source
COPY vendor/oauth2-proxy/ /src/
COPY deploy/pilot/gateway/build-helper*.go /tooling/

FROM ${GO_IMAGE} AS builder
ARG GO_IMAGE
ARG RUNTIME_IMAGE
ENV CGO_ENABLED=0 GOTOOLCHAIN=local GOWORK=off GOOS=linux GOARCH=amd64 \
    GOPROXY=https://proxy.golang.org GOSUMDB=sum.golang.org GOFLAGS=-mod=readonly \
    GOMAXPROCS=2
RUN --mount=from=gateway-source,source=/src,target=/src,readonly \
    --mount=from=gateway-source,source=/tooling,target=/tooling,readonly \
    --mount=from=runtime-base,source=/var/lib/dpkg/status.d,target=/runtime-base-status.d,readonly \
    --mount=type=secret,id=proxy_ca,required=false \
    set -eu; \
    cd /src; \
    if [ -s /run/secrets/proxy_ca ]; then \
      cat /etc/ssl/certs/ca-certificates.crt /run/secrets/proxy_ca > /tmp/orphic-build-ca.pem; \
      export SSL_CERT_FILE=/tmp/orphic-build-ca.pem; \
    fi; \
    go run /tooling/build-helper.go verify-source --source /src; \
    go mod download; go mod verify; \
    export GOPROXY=off; \
    go test /tooling/build-helper.go /tooling/build-helper_test.go; \
    go test -p 2 -count=1 ./pkg/sessions/persistence ./pkg/providers/oidc; \
    go test -p 2 -count=1 ./providers -run "TestLoginGov|TestOrphicRejectOversizedRSAJWK"; \
    go build -p 2 -trimpath -buildvcs=false \
      -ldflags="-s -w -X github.com/oauth2-proxy/oauth2-proxy/v7/pkg/version.VERSION=v7.15.5-orphic.2" \
      -o /out/bin/oauth2-proxy .; \
    go run /tooling/build-helper.go qualify --source /src --binary /out/bin/oauth2-proxy \
      --output /out/share --runtime-inventory /runtime-base-status.d \
      --go-image "${GO_IMAGE}" --runtime-image "${RUNTIME_IMAGE}"; \
    rm -rf /go/pkg/mod /root/.cache/go-build /tmp/orphic-build-ca.pem

FROM runtime-base AS runtime-common
USER 65532:65532
LABEL org.opencontainers.image.title="orphic-session-gateway" \
      org.opencontainers.image.version="v7.15.5-orphic.2" \
      org.opencontainers.image.source="https://github.com/orphicsystems/Orphic-Real-Time-System" \
      org.opencontainers.image.licenses="MIT" \
      io.orphic.gateway.upstream="bea3f04bf87b93f5354f392fe2216a88e6031350"
ENTRYPOINT ["/bin/oauth2-proxy"]

# Optional inline source-build fallback; this retains the original pinned Go
# container recipe. The canonical default below avoids duplicating the SDK and
# module cache in Docker's vfs store.
FROM runtime-common AS source-runtime
COPY --from=builder --chmod=0555 /out/bin/oauth2-proxy /bin/oauth2-proxy
COPY --from=builder /out/share/orphic /usr/local/share/orphic
COPY --from=builder /out/share/licenses /usr/local/share/licenses

# Supply only the exact context emitted/verified by ensure-gateway-build.py:
# --build-context gateway_build=/path/from/helper
FROM runtime-common AS runtime
COPY --from=gateway_build --chmod=0555 /bin/oauth2-proxy /bin/oauth2-proxy
COPY --from=gateway_build /share/orphic /usr/local/share/orphic
COPY --from=gateway_build /share/licenses /usr/local/share/licenses
