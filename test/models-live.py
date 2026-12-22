"""Manual acceptance only. Run from the checkout against a throwaway devctl instance.
HOME must be a fresh private directory shared with that instance; no actual keys.
"""
import json
import os
from pathlib import Path
import secrets
import subprocess
import time

home = Path.home()
instance = Path(os.environ['CB_DEV'])
config = home / '.config/codetovideo'
if (not home.name.endswith('-isolated') or config.exists() or not instance.name.endswith('-vh')
        or os.environ.get('CB_HOST', '127.0.0.1') != '127.0.0.1' or not os.environ.get('CB_PORT')):
    raise SystemExit('Requires a fresh isolated HOME and matching verification instance')
var = 'OPENAI_API_KEY'
marker = secrets.token_hex(32)
responses = []


def check(data):
    if any(x.encode() in data for x in [marker, marker[:12], marker[-12:]]):
        raise SystemExit('Credential echo detected')


def call(step, route='', data=None):
    args = ['dev/devctl', 'curl', 'api/clapperboard.models' + route]
    if data:
        args += ['-H', 'content-type: application/json', '--data-binary', '@-']
    start = time.monotonic()
    r = subprocess.run(args, input=json.dumps(data).encode() if data else None, capture_output=True, check=True)
    check(r.stdout + r.stderr)
    responses.append((step, round((time.monotonic() - start) * 1000, 1), r.stdout.decode()))
    return json.loads(r.stdout)


def keys(report):
    return [k['var'] for p in report['providers'] for k in p['keys'] if k['set']]


initial = call('GET')
assert not keys(initial)
assert call('bad_var', '.key', {'var': marker, 'value': marker})['error'] == 'bad_var'
assert call('bad_value', '.key', {'var': var, 'value': marker + '\nPATH='})['error'] == 'bad_value'
assert call('no_provider', '.test', {'provider': marker})['error'] == 'no_provider'
assert call('no_key', '.test', {'provider': 'openai'})['error'] == 'no_key'
# Confirm the listening instance is the one just started for this isolated HOME.
pid = subprocess.check_output(['lsof', '-t', '-iTCP:' + os.environ['CB_PORT'], '-sTCP:LISTEN']).decode().strip()
assert pid == (instance / '.pid').read_text().strip()
try:
    saved = call('POST key', '.key', {'var': var, 'value': marker})
    key_file = config / 'panel' / (var + '.json')
    # Guard against a mismatched DSH HOME before running any probe.
    assert keys(saved) == [var] and json.loads(key_file.read_text())['value'] == marker
    assert call('GET after save') == saved
    result = subprocess.run(['uv', 'run', '--script', 'skill/scripts/doctor.py'], capture_output=True)
    check(result.stdout + result.stderr)
    assert result.returncode in (0, 2) and any('openai:' in line and 'img.gen' in line for line in result.stdout.decode().splitlines())
    responses.append(('doctor.py', '-', '有'))
    assert call('POST test', '.test', {'provider': 'openai'})['ok'] is False
finally:
    assert not keys(call('POST delete', '.key', {'var': var, 'value': None}))
assert call('GET after delete') == initial
for root in [instance, home]:
    n = 0
    for parent, _, files in os.walk(root):
        for name in files:
            p = Path(parent) / name
            if p.is_symlink() or not p.is_file():
                continue
            with p.open('rb') as f:
                tail = b''
                while block := f.read(2**20):
                    check(tail + block)
                    tail = block[-64:]
            n += 1
    print(root.name, 'files:', n, 'hits: 0')
for step, ms, raw in responses:
    print(step, ms, 'ms', raw)
