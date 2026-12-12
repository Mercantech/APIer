#!/usr/bin/env bash
set -euo pipefail

image=$(docker build -q ./web)
gateway_image=$(docker build -q -f gateway/Dockerfile .)
network=$(docker network create "apier-http-$$-$RANDOM")
container=''
gateway=''
cleanup() {
    if [[ -n "$gateway" ]]; then docker rm -f "$gateway" >/dev/null; fi
    if [[ -n "$container" ]]; then docker rm -f "$container" >/dev/null; fi
    docker network rm "$network" >/dev/null
}
trap cleanup EXIT
# Keep the peer on the network during the outage so the gateway never sees
# stale DNS. The second alias gives the API probe a closed port (5104).
container=$(docker run --rm -d --network "$network" --network-alias apier-web \
    --network-alias opgaver-api -p 127.0.0.1::80 "$image" sh -c 'nginx && exec sleep 600')
base="http://$(docker port "$container" 80/tcp)"
url="$base/teori/http/teapot"

request() {
    curl -siS --max-time 5 "$@" | tr -d '\r'
}

# Docker can publish a port before nginx accepts requests (reset or refusal).
# Wait on the healthy catalog, never retry an intentional error response.
wait_ready() {
    curl -fsS --retry 5 --retry-all-errors --retry-delay 1 --max-time 5 "$base/" >/dev/null
}

wait_ready
redirect=$(request "$url?test=1")
grep -q '^HTTP/1.1 301 ' <<<"$redirect"
grep -Fiqx 'Location: /teori/http/teapot/?test=1' <<<"$redirect"

check_result() {
    local response
    response=$(request "$url/$1")
    grep -q "^HTTP/1.1 $2 " <<<"$response"
    grep -Fiqx 'Cache-Control: no-store' <<<"$response"
    grep -Fiqx 'Content-Type: application/json' <<<"$response"
    grep -Fqx "{\"status\":$2,\"message\":\"$3\"}" <<<"$response"
    echo "GET $1: HTTP $2"
}

check_result kaffe 418 'Jeg er en tekande.'
check_result te 200 'Din te er klar.'
denied=$(request -X POST "$url/te")
grep -q '^HTTP/1.1 405 ' <<<"$denied"
grep -Fiqx 'Allow: GET, HEAD' <<<"$denied"

check_page() {
    local response
    echo "GET + HEAD $1: HTTP $2"
    response=$(request "$base$1")
    grep -q "^HTTP/1.1 $2 " <<<"$response"
    grep -Fq "$3" <<<"$response"
    if (( $2 >= 500 )); then
        grep -Fiqx 'Cache-Control: no-store' <<<"$response"
        grep -Fiq 'Content-Type: text/html' <<<"$response"
        grep -Fq "HTTP $2" <<<"$response"
    fi
    response=$(request --head "$base$1")
    grep -q "^HTTP/1.1 $2 " <<<"$response"
    if (( $2 >= 500 )); then grep -Fiqx 'Cache-Control: no-store' <<<"$response"; fi
}

for path in '/siden-findes-ikke?fra=test' /teori/forkert/side/ /demo/forkert /docs/ukendt /404/ /404.html; do
    check_page "$path" 404 '<main id="lost">'
done
check_page /lost.css 200 'Content-Type: text/css'
check_page /lost.js 200 'Content-Type: application/javascript'
check_page / 200 'id="katalog"'
check_page '/auth/callback?test=1' 200 'class="auth-callback"'
check_page '/v1/docs/?fra=test' 301 'Location: /docs/?fra=test'

for path in /500 /500/ /500.html; do check_page "$path" 500 '<main id="broken">'; done

gateway=$(docker run --rm -d --network "$network" -p 127.0.0.1::80 "$gateway_image")
base="http://$(docker port "$gateway" 80/tcp)"
wait_ready
check_page /404/ 404 '<main id="lost">'
check_page '/500/?test=1' 500 '<main id="broken">'
api_response=$(request "$base/api/test")
grep -q '^HTTP/1.1 502 ' <<<"$api_response"
if grep -Fq '<main id="broken">' <<<"$api_response"; then
    echo "Gateway replaced an API response with the web error page." >&2
    exit 1
fi

docker exec "$container" nginx -s stop
check_page / 502 '<main id="broken">'
