#!/bin/sh
set -eu

mise install --locked

# Export self-contained artifacts by image profile; no runtime mise activation.
install -d /out/cloud/opt /out/cloud/usr/local/bin \
    /out/review/opt/herdr /out/review/usr/local/bin

install -D -m 0755 "$(mise which ttt)" /out/editor/usr/local/bin/ttt

# mise can report an empty directory in the BuildKit cache as installed.
sdk=$(mise where gcloud)
if [ ! -x "$sdk/bin/gcloud" ]; then
    mise install --locked --force gcloud
fi
cp -a "$sdk" /out/cloud/opt/google-cloud-sdk
install -m 0755 "$(mise which terraform)" /out/cloud/usr/local/bin/terraform
for tool in gcloud gsutil bq; do
    test -x "/out/cloud/opt/google-cloud-sdk/bin/$tool"
    ln -s "/opt/google-cloud-sdk/bin/$tool" "/out/cloud/usr/local/bin/$tool"
done

for tool in ruff ty; do
    install -D -m 0755 "$(mise which "$tool")" "/out/python/usr/local/bin/$tool"
done

cp -a "$(dirname "$(mise which hunk)")" /out/review/opt/hunk
cp -a "$(dirname "$(mise which herdr-core)")" /out/review/opt/herdr-core
install -m 0755 "$(mise which herdr)" /out/review/usr/local/bin/herdr
/out/review/usr/local/bin/herdr --skill > /out/review/opt/herdr/SKILL.md
