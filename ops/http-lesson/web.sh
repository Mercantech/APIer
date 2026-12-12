#!/usr/bin/env bash
set -euo pipefail

image=$(docker build -q ./web)
container=$(docker run --rm -d -p 127.0.0.1::80 "$image")
trap 'docker rm -f "$container" >/dev/null' EXIT
base="http://$(docker port "$container" 80/tcp)"
url="$base/teori/http/teapot"

request() {
    curl -siS --retry 5 --retry-connrefused --retry-delay 1 --max-time 5 "$@" | tr -d '\r'
}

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
    response=$(request --head "$base$1")
    grep -q "^HTTP/1.1 $2 " <<<"$response"
}

for path in '/siden-findes-ikke?fra=test' /teori/forkert/side/ /demo/forkert /docs/ukendt /404/ /404.html; do
    check_page "$path" 404 '<main id="lost">'
done
check_page /lost.css 200 'Content-Type: text/css'
check_page /lost.js 200 'Content-Type: application/javascript'
check_page / 200 'id="katalog"'
check_page '/auth/callback?test=1' 200 'class="auth-callback"'
check_page '/v1/docs/?fra=test' 301 'Location: /docs/?fra=test'
