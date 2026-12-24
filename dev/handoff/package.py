"""After node dev/pack.mjs [--out DIR]: python3 dev/handoff/package.py [DIR]. Writes the ZIP next to the tgz, dist/ by default."""
from hashlib import sha256
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import io, json, sys, tarfile

here = Path(__file__).resolve().parent
repo = here.parents[1]
version = json.loads((repo/'package.json').read_text())['version']
if not __debug__ or version != '0.5.0-pre.5':
    raise ValueError('Expected 0.5.0-pre.5 and Python checks enabled')
dist = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else repo / 'dist'
tgz = dist / f'dsh-clapperboard-{version}.tgz'
out = tgz.with_name(f'Clapperboard-{version}-DSH.zip')
payload = tgz.read_bytes()
with tarfile.open(fileobj=io.BytesIO(payload)) as ar:
    assert len(ar.getnames()) == len(set(ar.getnames()))
    excluded = {'node_modules', '.venv', '.uv-cache', '__pycache__', 'models'}
    for a in ar:
        assert a.isfile() and a.name.startswith('package/') and '..' not in a.name and '\\' not in a.name, a.name
        assert excluded.isdisjoint(a.name.split('/')) and not a.name.endswith(('.safetensors', '.npz', '.pyc')), a.name
        if a.name.startswith('package/skill/scripts/cuecut/'):
            assert a.name.endswith(('.mjs', '.py')), a.name
    pkg = json.load(ar.extractfile('package/package.json'))
    assert pkg['version'] == version and pkg['name'] == 'dsh-clapperboard' and pkg['private'] is True
    assert not pkg.get('scripts') and pkg['dependencies'] == {'popost':'4.6.31'}
    assert not pkg.get('bundledDependencies') and not pkg.get('bundleDependencies')
    cuecut = Path('skill/scripts/cuecut')
    scripts = [cuecut/name for name in ('align.mjs', 'art.py', 'build.mjs', 'plan.mjs', 'render.mjs', 'run.mjs')]
    samples = [f'samples/try/{clip}.mp4' for clip in 'abc']
    assert {n for n in ar.getnames() if n.startswith('package/samples/')} == {'package/' + n for n in samples}, 'Expected only samples/try/{a,b,c}.mp4'
    preview = ('host/try.js', 'host/try-assets.js', 'host/try-recipes.js', 'host/try-render.js', 'host/try-clean.js')
    for name in ('README.md', 'LICENSE', 'NOTICE', 'docs/INSTALL.md', 'skill/scripts/asr.py',
                 *map(str, scripts), *preview, *samples):
        data = ar.extractfile('package/' + name).read()
        assert data and data == (repo/name).read_bytes(), name

def fill(name):
    return (here/name).read_text().replace('@VERSION@', version).replace('@PACKAGE_HASH@', sha256(payload).hexdigest())

setup = fill('setup.mjs').encode()
readme = fill('README.md').replace('@SETUP_HASH@', sha256(setup).hexdigest()).encode()
with ZipFile(out, 'x', ZIP_DEFLATED) as z:
    z.comment = b'Clapperboard for DeepSeek Harness on Mac. Read README.md first. Ask before installing.'
    z.writestr('README.md', readme)
    z.writestr('setup.mjs', setup)
    z.writestr(tgz.name, payload)
with ZipFile(out) as z:
    assert z.testzip() is None and len(z.namelist()) == 3
print(out.name, out.stat().st_size, sha256(out.read_bytes()).hexdigest())
