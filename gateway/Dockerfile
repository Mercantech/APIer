FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/nginx.conf
ARG DMR_UPSTREAM=opgaver-api
RUN case "$DMR_UPSTREAM" in opgaver-api|opgaver-dmr-http) ;; *) exit 1 ;; esac \
    && sed -i "s/DMR_UPSTREAM_HOST/$DMR_UPSTREAM/g" /etc/nginx/nginx.conf
EXPOSE 80
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=5 \
  CMD wget -q -O /dev/null http://127.0.0.1/go/health || exit 1


