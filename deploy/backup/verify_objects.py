"""Verify hashes and (optionally) every external reference in a restored database."""
import argparse
import hashlib
import json
from pathlib import Path

def verify(root, database=False):
    root = Path(root)
    objects = (root / 'objects').resolve()
    rows = json.loads((root / 'manifest.json').read_text(encoding='utf-8'))
    manifest = {row['key']: row['sha256'].upper() for row in rows}
    if len(manifest) != len(rows):
        raise ValueError('Duplicate keys in manifest')
    for key, sha in manifest.items():
        path = (objects / key).resolve()
        if not path.is_relative_to(objects):
            raise ValueError('Unsafe document key')
        with path.open('rb') as data:
            if hashlib.file_digest(data, 'sha256').hexdigest().upper() != sha:
                raise ValueError('Document SHA-256 mismatch: ' + key)
    if database:
        import psycopg2
        with psycopg2.connect('') as connection, connection.cursor() as cursor:
            cursor.execute('select storage_key,sha256 from documents where storage_key is not null')
            expected = {key: sha.upper() for key, sha in cursor.fetchall()}
            if expected != manifest:
                raise ValueError('Restored DB references do not match the manifest')
            cursor.execute("select count(*) from documents where content is not null and upper(encode(sha256(content),'hex'))<>upper(sha256)")
            if cursor.fetchone()[0]:
                raise ValueError('Inline document SHA-256 mismatch')
    print(f'PASS: {len(manifest)} document references and SHA-256 hashes verified')

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('snapshot')
    parser.add_argument('--database', action='store_true')
    args = parser.parse_args()
    verify(args.snapshot, args.database)
