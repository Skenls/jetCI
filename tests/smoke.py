"""Run only on a disposable local Docker engine with ports 8787/18080 free."""
import json
import os
from pathlib import Path
import secrets
import subprocess as sp
import tempfile
import time
import urllib.request as http
from urllib.error import HTTPError

root = Path(__file__).resolve().parents[1]
token = secrets.token_hex(32)
base = 'http://127.0.0.1:8787/api/'


def request(action='', auth=True, expected=200):
    url = base + ('actions/' + action if action else 'status')
    req = http.Request(url, method='POST' if action else 'GET')
    if auth:
        req.add_header('Authorization', 'Bearer ' + token)
    try:
        with http.urlopen(req, timeout=4) as response:
            assert response.status == expected
            if not action:
                return json.load(response)
    except HTTPError as err:
        assert err.code == expected, err.code


def run(action, success=True):
    request(action, expected=202)
    if action == 'build':
        request('restart', expected=409)
    for _ in range(300):
        time.sleep(.25)
        state = request()
        if not state['busy']:
            print(action, state['stage'], flush=True)
            assert (state['stage'] == 'готово') == success
            return state
    raise TimeoutError(action)


def docker(*args):
    return sp.check_output(['docker', *args], text=True).strip()


def check(version):
    with http.urlopen('http://127.0.0.1:18080', timeout=3) as response:
        assert response.read().strip() == version.encode()


with tempfile.TemporaryDirectory(dir=root / 'backend/target') as tmp:
    repo = Path(tmp) / 'repo'
    sp.run(['git', 'init', '-q', repo], check=True)
    if docker('ps', '-aq', '--filter', 'name=jetci') or docker('network', 'ls', '-q', '--filter', 'name=jetci'):
        raise RuntimeError('jetci resources already exist')
    with sp.Popen([root / 'backend/target/debug/jetci'], cwd=tmp,
                  env=dict(os.environ, JETCI_TOKEN=token, JETCI_WRITE='0')) as readonly:
        try:
            time.sleep(.5)
            assert readonly.poll() is None
            assert not request()['writable']
            request('restart', expected=403)
            request('restart', auth=False, expected=401)
        finally:
            readonly.terminate()
    process = sp.Popen([root / 'backend/target/debug/jetci'], cwd=tmp,
                       env=dict(os.environ, JETCI_TOKEN=token, JETCI_REPO=str(repo), JETCI_WRITE='1'))
    try:
        time.sleep(.5)
        assert process.poll() is None
        request(auth=False, expected=401)
        request('deploy', expected=412)
        for version in ['one', 'two', 'broken']:
            (repo / 'Dockerfile').write_text(f"""FROM busybox:1.37 AS test
RUN httpd --help 2>&1 | grep httpd
FROM busybox:1.37
RUN echo {version} > /index.html
HEALTHCHECK --interval=1s --timeout=1s --retries=1 CMD test {version} != broken
CMD ["httpd", "-f", "-p", "8080"]
""")
            sp.run(['git', 'add', 'Dockerfile'], cwd=repo, check=True)
            sp.run(['git', '-c', 'user.name=Test', '-c', 'user.email=test@example.com',
                    'commit', '-qm', version], cwd=repo, check=True)
            run('build')
            run('deploy', version != 'broken')
            check('two' if version == 'broken' else version)
        run('rollback')
        check('one')
        run('restart')
        check('one')
    finally:
        process.terminate()
        process.wait()
        for name in ['jetci-app', 'jetci-backup']:
            if docker('ps', '-aq', '--filter', 'name=^/' + name + '$', '--filter', 'label=jetci.managed=app'):
                docker('rm', '-f', name)
        if docker('network', 'ls', '-q', '--filter', 'name=^jetci-private$', '--filter', 'label=jetci.managed=app'):
            docker('network', 'rm', 'jetci-private')
