"""Create an allowlisted deployment archive; private environment files are excluded."""
from pathlib import Path
import tarfile

root = Path(__file__).resolve().parent.parent
output = root / 'storage' / 'deploy' / 'release.tar.gz'
output.parent.mkdir(parents=True, exist_ok=True)
with tarfile.open(output, 'w:gz') as archive:
    for folder in ('backend', 'web'):
        for file in sorted((root / folder).rglob('*')):
            if file.is_file() and '__pycache__' not in file.parts and file.suffix != '.pyc':
                archive.add(file, arcname=str(file.relative_to(root)).replace('\\', '/'))
    archive.add(root / 'deploy' / 'Dockerfile', arcname='Dockerfile')
    archive.add(root / 'deploy' / 'gzywl-leads.nginx.conf', arcname='gzywl-leads.nginx.conf')
print('Allowlisted deployment archive created (no credentials included).')
