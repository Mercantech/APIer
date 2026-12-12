FROM nginx:1.27-alpine
COPY gateway/nginx.conf /etc/nginx/nginx.conf
ARG DMR_UPSTREAM=opgaver-api
RUN case "$DMR_UPSTREAM" in opgaver-api|opgaver-dmr-http) ;; *) exit 1 ;; esac \
    && sed -i "s/DMR_UPSTREAM_HOST/$DMR_UPSTREAM/g" /etc/nginx/nginx.conf

# Én selvstændig fejlside, med korrekt kode og titel også ved gatewayfejl.
COPY web/public/500.html /usr/share/nginx/html/_server-error/500.html
RUN set -eu; cd /usr/share/nginx/html/_server-error; \
    for code in 502 503 504; do \
        case "$code" in \
            502) title='Bad Gateway' ;; \
            503) title='Service Unavailable' ;; \
            504) title='Gateway Timeout' ;; \
        esac; \
        sed -e "s/HTTP 500/HTTP $code/g" -e "s/>500</>$code</g" \
            -e "s/kode-500/kode-$code/g" -e "s/Internal Server Error/$title/g" \
            500.html > "$code.html"; \
    done
EXPOSE 80
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=5 \
  CMD wget -q -O /dev/null http://127.0.0.1/go/health || exit 1


