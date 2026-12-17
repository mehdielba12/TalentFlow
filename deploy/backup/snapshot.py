"""One PostgreSQL snapshot plus immutable S3 objects, protected from garbage collection."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import shutil
import boto3
import psycopg2
from verify_objects import verify

root = Path('/scratch/snapshot')
if root.resolve() != Path('/scratch/snapshot'):
    raise ValueError('Unsafe snapshot directory')
if root.exists():
    shutil.rmtree(root)
root.mkdir(parents=True, exist_ok=True)
# The application GC takes this same lock in a transaction. Session lock release is
# automatic on crashes; it covers snapshot export, pg_dump and copying all objects.
connection = psycopg2.connect('')
connection.autocommit = True
try:
    with connection.cursor() as cursor:
        cursor.execute('select pg_advisory_lock(724303)')
        try:
            cursor.execute('begin isolation level repeatable read read only')
            cursor.execute('select pg_export_snapshot()')
            snapshot = cursor.fetchone()[0]
            subprocess.run(['pg_dump', '--format=custom', '--snapshot=' + snapshot, '--file=' + str(root / 'talentflow.dump')], check=True, timeout=1800)
            cursor.execute('select storage_key,sha256 from documents where storage_key is not null order by storage_key')
            manifest = [{'key': key, 'sha256': sha.upper()} for key, sha in cursor.fetchall()]
            if manifest:
                s3 = boto3.client('s3', endpoint_url=os.environ.get('DOCUMENT_S3_ENDPOINT') or None,
                    aws_access_key_id=os.environ['DOCUMENT_S3_ACCESS_KEY'], aws_secret_access_key=os.environ['DOCUMENT_S3_SECRET_KEY'],
                    region_name=os.environ.get('DOCUMENT_S3_REGION', 'us-east-1'))
                for item in manifest:
                    target = root / 'objects' / item['key']
                    if not target.resolve().is_relative_to((root / 'objects').resolve()):
                        raise ValueError('Unsafe document key')
                    target.parent.mkdir(parents=True, exist_ok=True)
                    s3.download_file(os.environ.get('DOCUMENT_S3_BUCKET', 'talentflow-documents'), item['key'], str(target))
            (root / 'manifest.json').write_text(json.dumps(manifest), encoding='utf-8')
            verify(root)
            dump = root / 'talentflow.dump'
            (root / 'talentflow.dump.sha256').write_text(hashlib.file_digest(dump.open('rb'), 'sha256').hexdigest())
            cursor.execute('commit')
        finally:
            cursor.execute('rollback')
            cursor.execute('select pg_advisory_unlock(724303)')
finally:
    connection.close()
