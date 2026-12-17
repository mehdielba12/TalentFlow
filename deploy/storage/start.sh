#!/bin/sh
# Local S3-compatible document storage (SeaweedFS). The API is the only client:
# one identity whose secret comes from the environment; no port is published.
set -eu
: "${S3_ACCESS_KEY:?Set the storage access key}"
: "${S3_SECRET_KEY:?Set the storage secret key}"
umask 077
cat > /tmp/s3.json <<JSON
{"identities":[{"name":"talentflow","credentials":[{"accessKey":"${S3_ACCESS_KEY}","secretKey":"${S3_SECRET_KEY}"}],"actions":["Admin","Read","Write","List","Tagging"]}]}
JSON
# All SeaweedFS roles run in this container, so they reach each other on loopback.
exec weed server -dir=/data -ip=127.0.0.1 -ip.bind=0.0.0.0 -master.volumeSizeLimitMB=1024 -volume.max=0 -s3 -s3.port=8333 -s3.config=/tmp/s3.json
