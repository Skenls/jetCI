"""Run only on a disposable local Docker engine with ports 8787/18080/18081 free."""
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
viewer = secrets.token_hex(32)
base = 'http://127.0.0.1:8787/api/'


def request(action='', auth=True, expected=200, project='app', credential=token):
    url = base + ('actions/' + action if action else 'status')
    req = http.Request(url + '?project=' + project, method='POST' if action else 'GET')
    if auth:
        req.add_header('Authorization', 'Bearer ' + credential)
    try:
        with http.urlopen(req, timeout=4) as response:
            assert response.status == expected
            if not action:
                return json.load(response)
    except HTTPError as err:
        assert err.code == expected, err.code


def admin(endpoint, payload=None, credential=token, expected=200):
    req = http.Request(base + endpoint, data=json.dumps(payload).encode() if payload else None,
                       headers={'Authorization': 'Bearer ' + credential, 'Content-Type': 'application/json'})
    try:
        with http.urlopen(req, timeout=16) as response:
            assert response.status == expected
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
    sp.run(['git', 'init', '-q', '-b', 'main', repo], check=True)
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
    config = Path(tmp) / 'projects.json'
    config.write_text(json.dumps([dict(name='extra', repo=str(repo), branch='main', port=18081)]))
    process = sp.Popen([root / 'backend/target/debug/jetci'], cwd=tmp,
                       env=dict(os.environ, JETCI_TOKEN=token, JETCI_REPO=str(repo), JETCI_WRITE='1',
                                JETCI_VIEWER_TOKEN=viewer, JETCI_PROJECTS=str(config)))
    try:
        time.sleep(.5)
        assert process.poll() is None
        request(auth=False, expected=401)
        assert not request(credential=viewer)['writable']
        request('build', expected=403, credential=viewer)
        admin('inspect?source=networks', credential=viewer, expected=403)
        admin('change', dict(op='create', name='probe'), credential=viewer, expected=403)
        admin('change', dict(op='unsupported'), expected=422)
        request('build', expected=404, project='unknown')
        request('deploy', expected=412)
        for version in ['one', 'two', 'broken']:
            (repo / 'Dockerfile').write_text(f"""FROM busybox:1.37 AS test
RUN httpd --help 2>&1 | grep httpd
FROM busybox:1.37
RUN echo {version} > /index.html
HEALTHCHECK --interval=1s --timeout=1s --retries=1 CMD test {version} != broken
CMD ["sh", "-c", "echo start-marker; echo secret=hidden-marker >&2; echo error-marker >&2; exec httpd -f -p 8080"]
""")
            sp.run(['git', 'add', 'Dockerfile'], cwd=repo, check=True)
            sp.run(['git', '-c', 'user.name=Test', '-c', 'user.email=test@example.com',
                    'commit', '-qm', version], cwd=repo, check=True)
            run('build')
            run('deploy', version != 'broken')
            check('two' if version == 'broken' else version)
        run('rollback')
        check('one')
        logs = admin('inspect?source=container/app&lines=25')['data']
        assert 'error-marker' in logs and 'start-marker' in logs and 'hidden-marker' not in logs
        assert admin('change', dict(op='create', name='probe'))['ok']
        assert admin('change', dict(op='connect', name='probe', project='app'))['ok']
        assert 'jetci-app' in admin('inspect?source=networks')['data'][0]['members']
        assert 'error' in admin('change', dict(op='remove', name='probe'))
        assert admin('change', dict(op='disconnect', name='probe', project='app'))['ok']
        assert admin('change', dict(op='remove', name='probe'))['ok']
        run('stop')
        assert 'Exited' in request()['host']['docker']
        run('start')
        run('restart')
        check('one')
        assert not request(project='extra')['history']['events']
        process.terminate()
        process.wait()
        sp.run(['git', 'revert', '--no-edit', 'HEAD'], cwd=repo, check=True,
               env=dict(os.environ, GIT_COMMITTER_NAME='Test', GIT_COMMITTER_EMAIL='test@example.com',
                        GIT_AUTHOR_NAME='Test', GIT_AUTHOR_EMAIL='test@example.com'))
        config.write_text(json.dumps([dict(name='extra', repo=str(repo), branch='main', port=18081,
                                           auto=True, auto_deploy=True)]))
        process = sp.Popen([root / 'backend/target/debug/jetci'], cwd=tmp,
                           env=dict(os.environ, JETCI_TOKEN=token, JETCI_REPO=str(repo), JETCI_WRITE='1',
                                    JETCI_PROJECTS=str(config)))
        for _ in range(160):
            time.sleep(.5)
            state = request(project='extra')
            if state['history']['events'] and not state['busy']:
                break
        assert state['history']['deployed'] == state['history']['candidate'] and state['history']['deployed']
        assert state['history']['revision'] == sp.check_output(['git', 'rev-parse', 'HEAD'], cwd=repo, text=True).strip()
        with http.urlopen('http://127.0.0.1:18081', timeout=3) as response:
            assert response.read().strip() == b'two'
        check('one')
        assert [r['action'] for r in state['history']['runs'][:2]] == ['deploy', 'build']
        assert len(state['history']['runs'][1]['steps']) == 3
        request('build', expected=202)
        request('cancel', expected=202)
        time.sleep(1)
        assert 'отменена' in request()['stage']
        process.terminate()
        process.wait()
        docker('stop', 'jetci-extra')
        sp.run(['git', '-c', 'user.name=Test', '-c', 'user.email=test@example.com',
                'commit', '--allow-empty', '-qm', 'next revision'], cwd=repo, check=True)
        process = sp.Popen([root / 'backend/target/debug/jetci'], cwd=tmp,
                           env=dict(os.environ, JETCI_TOKEN=token, JETCI_REPO=str(repo), JETCI_WRITE='1',
                                    JETCI_PROJECTS=str(config)))
        for _ in range(120):
            time.sleep(.5)
            state = request(project='extra')
            if len(state['history']['runs']) > 2 and not state['busy']:
                break
        assert 'CD пропущен' in state['history']['runs'][0]['steps'][-1][0]
        assert docker('inspect', '-f', '{{.State.Running}}', 'jetci-extra') == 'false'
        print('auto deploy, stopped project, isolation, viewer and cancel OK')
    finally:
        process.terminate()
        process.wait()
        if docker('ps', '-aq', '--filter', 'name=^/jetci-extra$', '--filter', 'label=jetci.managed=extra'):
            docker('rm', '-f', 'jetci-extra')
        if docker('network', 'ls', '-q', '--filter', 'name=^jetci-extra-private$', '--filter', 'label=jetci.managed=extra'):
            docker('network', 'rm', 'jetci-extra-private')
        for name in ['jetci-app', 'jetci-backup']:
            if docker('ps', '-aq', '--filter', 'name=^/' + name + '$', '--filter', 'label=jetci.managed=app'):
                docker('rm', '-f', name)
        if docker('network', 'ls', '-q', '--filter', 'name=^jetci-link-probe$', '--filter', 'label=jetci.extra=true'):
            docker('network', 'rm', 'jetci-link-probe')
        if docker('network', 'ls', '-q', '--filter', 'name=^jetci-private$', '--filter', 'label=jetci.managed=app'):
            docker('network', 'rm', 'jetci-private')
