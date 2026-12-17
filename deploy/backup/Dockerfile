FROM postgres:17-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends restic ca-certificates python3 python3-boto3 python3-psycopg2 && rm -rf /var/lib/apt/lists/*
COPY run.sh /backup/run.sh
COPY snapshot.py verify_objects.py /backup/
RUN chmod 755 /backup/run.sh
ENTRYPOINT ["/backup/run.sh"]
