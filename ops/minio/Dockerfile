FROM mirror.gcr.io/library/alpine:3.23
ARG TARGETARCH
ARG MINIO_RELEASE=RELEASE.2025-09-07T16-13-09Z
RUN set -eu; \
    case "$TARGETARCH" in \
      amd64) sha=7c5bd8512c6e966455b1d198209358b2d191c77a83ab377c4073281065fb855f ;; \
      arm64) sha=5c83cd2cf151717ba0243f73e1c7802ff36e272b67144bdd7f1f7d684fd6f03d ;; \
      *) exit 1 ;; \
    esac; \
    wget -q -O /usr/local/bin/minio "https://github.com/minio/minio/releases/download/$MINIO_RELEASE/minio.linux-$TARGETARCH.$MINIO_RELEASE"; \
    echo "$sha  /usr/local/bin/minio" | sha256sum -c -; \
    chmod +x /usr/local/bin/minio
ENTRYPOINT ["/usr/local/bin/minio"]
