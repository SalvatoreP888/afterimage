#!/usr/bin/env python3
"""Create the portable source release; omit hosting identity, dependencies and QA."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

root = Path(__file__).resolve().parent.parent
destination = root / 'public/downloads/Afterimage_Prototype.zip'
destination.parent.mkdir(parents=True, exist_ok=True)
excluded = {'.git', '.openai', 'node_modules', 'dist', '.venv', '__pycache__', '.codex', 'test-results'}
files = [p for p in root.rglob('*') if p.is_file()
         and not any(part in excluded for part in p.relative_to(root).parts)
         and not p.relative_to(root).as_posix().startswith('public/downloads/')
         and not p.name.startswith('qa-') and p.suffix not in {'.log', '.pyc'}]
with ZipFile(destination, 'w', ZIP_DEFLATED, compresslevel=9) as archive:
    for path in sorted(files):
        archive.write(path, Path('Afterimage_Prototype') / path.relative_to(root))
with ZipFile(destination) as archive:
    assert archive.testzip() is None
    names = archive.namelist()
    assert 'Afterimage_Prototype/package-lock.json' in names
    assert 'Afterimage_Prototype/launch.command' in names
    assert not any('/.openai/' in n or '/node_modules/' in n for n in names)
print(f'Created {destination.name}: {len(files)} files, {destination.stat().st_size:,} bytes')
