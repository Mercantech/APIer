#!/usr/bin/env bash
set -euo pipefail

image=$(docker build -q ./web)
container=$(docker run --rm -d -p 127.0.0.1::80 "$image")
trap 'docker rm -f "$container" >/dev/null' EXIT
url="http://$(docker port "$container" 80/tcp)/teori/http/teapot"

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
