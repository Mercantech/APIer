FROM postgres:16-alpine
COPY Dmr/schema.sql /docker-entrypoint-initdb.d/10-dmr.sql
COPY ops/dmr-db/reader-init.sh /docker-entrypoint-initdb.d/20-reader.sh
COPY Dmr/lookup.sql /docker-entrypoint-initdb.d/30-lookup.sql
COPY ops/dmr-db/start.sh /usr/local/bin/start-dmr-db
RUN sed -i 's/\r$//' /usr/local/bin/start-dmr-db /docker-entrypoint-initdb.d/20-reader.sh \
    && chmod 755 /usr/local/bin/start-dmr-db /docker-entrypoint-initdb.d/20-reader.sh
ENTRYPOINT ["/usr/local/bin/start-dmr-db"]
CMD ["postgres"]
