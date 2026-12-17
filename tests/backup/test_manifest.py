import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest
sys.path.insert(0, '/backup')
from verify_objects import verify

class ManifestTests(unittest.TestCase):
    def test_accepts_intact_objects_and_rejects_missing_or_corrupt_objects(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            document = root / 'objects/documents/cv'
            document.parent.mkdir(parents=True)
            document.write_bytes(b'private pdf')
            (root / 'manifest.json').write_text(json.dumps([{'key': 'documents/cv', 'sha256': hashlib.sha256(b'private pdf').hexdigest()}]))
            verify(root)
            document.write_bytes(b'corrupt')
            with self.assertRaises(ValueError): verify(root)
            document.unlink()
            with self.assertRaises(FileNotFoundError): verify(root)

    def test_rejects_traversal_and_duplicate_manifest_keys(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            for rows in [[{'key': '../secret', 'sha256': 'bad'}], [{'key': 'a', 'sha256': 'bad'}, {'key': 'a', 'sha256': 'bad'}]]:
                (root / 'manifest.json').write_text(json.dumps(rows))
                with self.assertRaises(ValueError): verify(root)

if __name__ == '__main__': unittest.main()
