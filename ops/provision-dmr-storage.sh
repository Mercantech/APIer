#!/usr/bin/env bash
# Run once on the Linux Docker host. All resource names must be new.
set -euo pipefail
umask 077

fail() { printf '%s\n' "$*" >&2; exit 1; }
usage() {
    echo 'Usage: provision-dmr-storage.sh [--check] IMAGE_PARENT NEW_GB RETAINED_MAX_GB'
    echo 'Use decimal GB. Reserve the maximum simultaneous old DMR data, archives and backups.'
}

check_only=false
case "${1:-}" in
    --help|-h) usage; exit 0 ;;
    --check) check_only=true; shift ;;
esac
[[ $# == 3 ]] || { usage >&2; exit 2; }
base=$1
new_gb=$2
retained_gb=$3
[[ $new_gb =~ ^[1-9][0-9]{0,2}$ && $retained_gb =~ ^(0|[1-9][0-9]{0,2})$ ]] || fail 'Use nonnegative whole decimal GB and a positive image size.'
(( new_gb + retained_gb + 1 <= 130 )) || fail 'The new image, retained data and 1 GB for host logs would exceed 130 GB.'
bytes=$((new_gb * 1000000000))
mount_dir=/mnt/apier-dmr-bounded
pg_volume=apier-dmr-bounded-pg
archive_volume=apier-dmr-bounded-archive

[[ $EUID == 0 ]] || fail 'Run as root on the Docker host.'
[[ $base =~ ^/[a-zA-Z0-9._/-]+$ && -d $base && $(realpath -e -- "$base") == "$base" ]] || fail 'Use the canonical absolute path of an existing storage directory.'
# The unit and its loop image are opened as root, including after reboot.
ancestor=$base
while [[ -n $ancestor ]]; do
    [[ $(stat -c %u -- "$ancestor") == 0 ]] && (( (8#$(stat -c %a -- "$ancestor") & 022) == 0 )) || fail "Storage path must be controlled by root: $ancestor"
    ancestor=${ancestor%/*}
done
image="$base/apier-dmr-bounded.img"
unit=$(systemd-escape --path --suffix=mount "$mount_dir")
unit_path="/etc/systemd/system/$unit"
for item in "$image" "$mount_dir" "$unit_path"; do
    [[ ! -e $item && ! -L $item ]] || fail "Already exists: $item"
done
[[ $(cat /proc/1/comm) == systemd ]] && ! systemd-detect-virt --container --quiet || fail 'Run on the actual systemd host.'
for tool in systemctl findmnt docker fallocate mkfs.ext4 blockdev lsblk losetup; do
    command -v "$tool" >/dev/null || fail "Missing command: $tool"
done
[[ $(systemctl show "$unit" --property=LoadState --value) == not-found ]] || fail "A systemd mount unit is already registered: $unit"
if findmnt --fstab --mountpoint "$mount_dir" >/dev/null; then fail 'Mount point already appears in fstab.'; fi
case "$(findmnt -n -o FSTYPE -T "$base")" in ext4|xfs) ;; *) fail 'Use a local persistent ext4 or XFS filesystem for the image.' ;; esac
available=$(df -B1 --output=avail "$base" | tail -n 1)
(( available >= bytes + 1000000000 )) || fail 'Insufficient free space for physical allocation and the host margin.'

# Connect only to the local daemon via its CLI; no daemon socket in a container.
unset DOCKER_CONTEXT DOCKER_HOST
engine=(docker --host unix:///var/run/docker.sock)
platform=$("${engine[@]}" info --format '{{.OperatingSystem}}')
[[ $platform != *'Docker Desktop'* ]] || fail 'Run directly on the Linux Docker Engine host.'
existing=$("${engine[@]}" volume ls --format '{{.Name}}')
for volume in "$pg_volume" "$archive_volume"; do
    if grep -Fqx -- "$volume" <<<"$existing"; then fail "Docker volume already exists: $volume"; fi
done
observed_bytes=0
for role in opgaver_dmr_pgdata opgaver_dmr_archives; do
    names=$("${engine[@]}" volume ls --filter "label=com.docker.compose.volume=$role" --format '{{.Name}}')
    while IFS= read -r volume; do
        [[ -n $volume ]] || continue
        # A local bind volume may be inactive. Inspect its actual source
        # rather than du'ing Docker's then-empty volume mount point.
        storage=$("${engine[@]}" volume inspect -f '{{if eq .Driver "local"}}{{if .Options}}{{if eq (index .Options "type") "none"}}{{index .Options "device"}}{{end}}{{else}}{{.Mountpoint}}{{end}}{{end}}' "$volume")
        [[ $storage == /* && -d $storage ]] || fail "Could not measure the retained DMR volume: $volume"
        size=$(du -sx -B1 -- "$storage")
        observed_bytes=$((observed_bytes + ${size%%[[:space:]]*}))
    done <<<"$names"
done
(( observed_bytes <= retained_gb * 1000000000 )) || fail "Existing Compose DMR data ($observed_bytes bytes) already exceed the stated reserve."
printf 'New image: %s (%s bytes). Retained budget: %s GB. Host margin: 1 GB.\n' "$image" "$bytes" "$retained_gb"
$check_only && exit 0

created_image=false
created_mount=false
created_unit=false
attempted_volumes=()
owner_tag=$(cat /proc/sys/kernel/random/uuid)
owner_label=dk.mercantec.dmr.provision
cleanup() {
    local rc=$?
    (( rc != 0 )) || return 0
    trap - EXIT
    set +e
    for volume in "${attempted_volumes[@]}"; do
        existing=$("${engine[@]}" volume ls --format '{{.Name}}') || { echo 'Docker state unknown; preserving storage.' >&2; exit "$rc"; }
        grep -Fqx -- "$volume" <<<"$existing" || continue
        [[ $("${engine[@]}" volume inspect -f "{{index .Labels \"$owner_label\"}}" "$volume") == "$owner_tag" ]] || { echo 'Volume ownership could not be verified; preserving storage.' >&2; exit "$rc"; }
        "${engine[@]}" volume rm "$volume" || { echo 'Volume in use or cleanup failed; leaving its backing store intact.' >&2; exit "$rc"; }
    done
    if $created_unit; then
        systemctl disable --now "$unit" >/dev/null 2>&1
        if mountpoint -q "$mount_dir"; then echo 'Mount is busy; leaving unit and image intact.' >&2; exit "$rc"; fi
        rm -- "$unit_path"
        systemctl daemon-reload
    fi
    if $created_mount; then rmdir -- "$mount_dir" || exit "$rc"; fi
    if $created_image; then rm -- "$image"; fi
    exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
mkdir -m 0700 -- "$mount_dir"
created_mount=true
(set -C; : > "$image")
created_image=true
fallocate -l "$bytes" -- "$image"
# Avoid punching holes in the reserved file during filesystem creation.
mkfs.ext4 -q -F -E nodiscard -L apier-dmr "$image"
(( $(stat -c %b -- "$image") * 512 >= bytes )) || fail 'The backing filesystem did not physically reserve the full image.'
(set -C; cat > "$unit_path" <<EOF
[Unit]
Description=Bounded persistent storage for DMR
RequiresMountsFor=$base
Before=docker.service

[Mount]
What=$image
Where=$mount_dir
Type=ext4
Options=loop,nosuid,nodev,nodiscard

[Install]
WantedBy=local-fs.target
EOF
)
created_unit=true
chmod 0644 "$unit_path"
systemctl daemon-reload
systemctl enable --now "$unit"
device=$(findmnt -n -o SOURCE --mountpoint "$mount_dir")
[[ $(lsblk -dn -o TYPE "$device") == loop && $(blockdev --getsize64 "$device") == "$bytes" ]] || fail 'Mounted device has an unexpected type or size.'
[[ $(losetup -lnO BACK-FILE "$device") == "$image" ]] || fail 'Mounted loop device does not match the newly created image.'

# Only the mounted filesystem contains these source directories. With a
# missing mount, Docker's local driver cannot bind a directory on the root FS.
mkdir -m 0700 -- "$mount_dir/pgdata"
install -d -m 0700 -o 1654 -g 1654 "$mount_dir/archives"
for pair in "$pg_volume:pgdata" "$archive_volume:archives"; do
    volume=${pair%:*}
    source_dir="$mount_dir/${pair#*:}"
    attempted_volumes+=("$volume")
    "${engine[@]}" volume create --driver local --opt type=none --opt o=bind --opt "device=$source_dir" --label "$owner_label=$owner_tag" "$volume"
    [[ $("${engine[@]}" volume inspect -f "{{index .Labels \"$owner_label\"}}" "$volume") == "$owner_tag" ]] || fail 'A different process claimed this volume name.'
    [[ $("${engine[@]}" volume inspect -f '{{index .Options "device"}}' "$volume") == "$source_dir" ]] || fail 'Created volume has an unexpected binding.'
done
printf 'DMR_POSTGRES_VOLUME=%s\nDMR_ARCHIVE_VOLUME=%s\nDMR_BUDGET_BYTES=%s\n' "$pg_volume" "$archive_volume" "$bytes"
