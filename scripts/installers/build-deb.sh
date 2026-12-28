#!/usr/bin/env bash
# Usage: build-deb.sh <staged package dir> <version> <amd64|arm64> <output dir>
set -euo pipefail
src=$1; version=$2; arch=$3; out=$4
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
mkdir -p "$work/opt/agent-miki" "$work/usr/bin" "$work/DEBIAN" "$out"
cp -a "$src/." "$work/opt/agent-miki/"
ln -s /opt/agent-miki/bin/miki "$work/usr/bin/miki"
chmod 755 "$work" "$work/opt/agent-miki/bin/miki" "$work/opt/agent-miki/runtime/node/bin/node"
cat > "$work/DEBIAN/control" <<CONTROL
Package: agent-miki
Version: $version
Architecture: $arch
Maintainer: glayph <glayph@users.noreply.github.com>
Section: utils
Priority: optional
Depends: libc6, libstdc++6
Description: Agent Miki autonomous AI agent (self-contained, includes Node.js)
 Run "miki" to start, then open http://127.0.0.1:18800
CONTROL
dpkg-deb --root-owner-group --build "$work" "$out/agent-miki_${version}_${arch}.deb"
