#!/usr/bin/env python3
from contextlib import closing
import gzip
import json
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import unittest
from player_db_storage import ARCHIVE, DB_NAME, pack, restore, stage

class StorageTests(unittest.TestCase):
    def test_lossless_parts_wal_and_corruption(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            db = sqlite3.connect(root / DB_NAME)
            db.execute('PRAGMA journal_mode=WAL')
            db.execute('CREATE TABLE players (id INTEGER, name TEXT, stats TEXT)')
            expected = [(i, 'Çağlar Söyüncü', json.dumps({'goals': i, 'injury': None})) for i in range(200)]
            db.executemany('INSERT INTO players VALUES (?,?,?)', expected)
            db.commit()
            manifest = pack(root, chunk_bytes=4096)
            self.assertGreater(len(manifest['parts']), 1)
            db.close()
            (root / DB_NAME).unlink()
            restore(root)
            with closing(sqlite3.connect(root / DB_NAME)) as recovered:
                self.assertEqual(recovered.execute('SELECT * FROM players').fetchall(), expected)
            original = (root / DB_NAME).read_bytes()
            part = root / ARCHIVE / manifest['parts'][0]['file']
            part.write_bytes(gzip.compress(b'wrong data'))
            with self.assertRaises(ValueError):
                restore(root)
            self.assertEqual((root / DB_NAME).read_bytes(), original)

    def test_legacy_and_staging_does_not_commit_raw_db(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            self.assertFalse(restore(root).exists())
            with sqlite3.connect(root / DB_NAME) as db:
                db.execute('CREATE TABLE sample (name TEXT)')
                db.execute("INSERT INTO sample VALUES ('Mbappé')")
                db.commit()
            subprocess.run(['git', 'init', '-q', str(root)], check=True)
            subprocess.run(['git', 'add', DB_NAME], cwd=root, check=True)
            subprocess.run(['git', '-c', 'user.name=test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'legacy'], cwd=root, check=True)
            stage(root)
            files = subprocess.check_output(['git', 'ls-files'], cwd=root, text=True).splitlines()
            self.assertNotIn(DB_NAME, files)
            self.assertIn(f'{ARCHIVE}/manifest.json', files)
            self.assertTrue((root / DB_NAME).exists())
            # No timestamps or gzip metadata churn on unchanged data.
            before = (root / ARCHIVE / 'manifest.json').read_bytes()
            stage(root)
            self.assertEqual((root / ARCHIVE / 'manifest.json').read_bytes(), before)

if __name__ == '__main__':
    unittest.main()
