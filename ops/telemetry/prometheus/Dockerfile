FROM prom/prometheus:v3.16.0
COPY prometheus.yml /etc/prometheus/prometheus.yml
COPY rollups.yml /etc/prometheus/rollups.yml
CMD ["--config.file=/etc/prometheus/prometheus.yml", "--storage.tsdb.path=/prometheus", "--web.enable-otlp-receiver"]
