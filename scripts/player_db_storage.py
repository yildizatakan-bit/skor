#!/usr/bin/env python3
"""Lossless, checksummed player SQLite storage in bounded gzip pieces.

The working SQLite database remains local. Git stores only the manifest and
pieces; legacy checkouts remain readable until their first successful pack.
"""
from __future__ import annotations
from contextlib import closing
import argparse
import gzip
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import tempfile

DB_NAME = 'player_data.sqlite3'
ARCHIVE = 'player_data_archive'
CHUNK_BYTES = 16 * 1024 * 1024


def restore(root=Path('.')):
    root = Path(root)
    target = root / DB_NAME
    manifest_path = root / ARCHIVE / 'manifest.json'
    if not manifest_path.exists():
        return target  # Legacy or optional database; never create an empty one.
    manifest = json.loads(manifest_path.read_text())
    if manifest.get('format') != 1 or not manifest.get('parts'):
        raise ValueError('Unsupported or empty player database manifest')
    digest = hashlib.sha256()
    total = 0
    fd, name = tempfile.mkstemp(prefix='.player-db-', dir=root)
    try:
        with os.fdopen(fd, 'wb') as output:
            for part in manifest['parts']:
                filename = part['file']
                if Path(filename).name != filename or not filename.endswith('.gz'):
                    raise ValueError('Invalid player database part path')
                data = gzip.decompress((root / ARCHIVE / filename).read_bytes())
                if len(data) != part['bytes'] or hashlib.sha256(data).hexdigest() != part['sha256']:
                    raise ValueError('Player database part checksum mismatch')
                output.write(data)
                digest.update(data)
                total += len(data)
        if total != manifest['bytes'] or digest.hexdigest() != manifest['sha256']:
            raise ValueError('Player database checksum mismatch')
        # Never replace a working database with a partially restored archive.
        with closing(sqlite3.connect(f'file:{name}?mode=ro', uri=True)) as db:
            if db.execute('PRAGMA quick_check').fetchone()[0] != 'ok':
                raise ValueError('Restored player database is invalid')
        if target.exists():
            # Legacy WAL databases can leave sidecars after read-only opens.
            # Checkpoint through SQLite; never discard committed WAL frames.
            with closing(sqlite3.connect(target, timeout=30)) as current:
                busy, _, _ = current.execute('PRAGMA wal_checkpoint(TRUNCATE)').fetchone()
                if busy:
                    raise RuntimeError('Player database is busy during restore')
                current.execute('PRAGMA journal_mode=DELETE')
        for suffix in ('-wal', '-shm'):
            if Path(str(target) + suffix).exists():
                raise RuntimeError('Close player database before restore')
        os.replace(name, target)
    finally:
        Path(name).unlink(missing_ok=True)
    return target


def pack(root=Path('.'), chunk_bytes=CHUNK_BYTES):
    root = Path(root)
    source = root / DB_NAME
    if not source.exists():
        raise FileNotFoundError(source)
    archive = root / ARCHIVE
    archive.mkdir(exist_ok=True)
    # SQLite's backup API includes committed WAL data without deleting rows or
    # altering the source. Call only after collectors have closed connections.
    fd, name = tempfile.mkstemp(prefix='.player-db-backup-', dir=root)
    os.close(fd)
    try:
        with closing(sqlite3.connect(f'file:{source.resolve()}?mode=ro', uri=True)) as src:
            with closing(sqlite3.connect(name)) as snapshot:
                src.backup(snapshot)
                snapshot.execute('PRAGMA journal_mode=DELETE')
                if snapshot.execute('PRAGMA quick_check').fetchone()[0] != 'ok':
                    raise ValueError('Player database failed integrity check')
        digest = hashlib.sha256()
        parts = []
        with open(name, 'rb') as stream:
            while data := stream.read(chunk_bytes):
                sha = hashlib.sha256(data).hexdigest()
                filename = f'part-{len(parts):05d}-{sha}.gz'
                dest = archive / filename
                if not dest.exists():
                    temporary = dest.with_suffix('.tmp')
                    temporary.write_bytes(gzip.compress(data, compresslevel=6, mtime=0))
                    os.replace(temporary, dest)
                digest.update(data)
                parts.append({'file': filename, 'bytes': len(data), 'sha256': sha})
        manifest = {'format': 1, 'bytes': sum(p['bytes'] for p in parts),
                    'sha256': digest.hexdigest(), 'parts': parts}
        temporary = archive / 'manifest.tmp'
        temporary.write_text(json.dumps(manifest, sort_keys=True, indent=2) + '\n')
        os.replace(temporary, archive / 'manifest.json')
        keep = {p['file'] for p in parts}
        for old in archive.glob('part-*.gz'):
            if old.name not in keep:
                old.unlink()
        return manifest
    finally:
        Path(name).unlink(missing_ok=True)


def stage(root=Path('.')):
    root = Path(root)
    manifest = pack(root)
    ignore = root / '.gitignore'
    content = ignore.read_text() if ignore.exists() else ''
    for pattern in ('/player_data.sqlite3', '/player_data.sqlite3-wal', '/player_data.sqlite3-shm'):
        if pattern not in content.splitlines():
            content = content.rstrip('\n') + '\n' + pattern + '\n'
    ignore.write_text(content)
    subprocess.run(['git', 'rm', '--cached', '--ignore-unmatch', '--', DB_NAME], cwd=root, check=True)
    subprocess.run(['git', 'add', '-A', '--', ARCHIVE, '.gitignore'], cwd=root, check=True)
    print(f"Player database: {manifest['bytes']} bytes in {len(manifest['parts'])} bounded pieces")


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=('restore', 'pack', 'stage'))
    parser.add_argument('root', nargs='?', type=Path, default=Path('.'))
    args = parser.parse_args()
    globals()[args.action](args.root)
