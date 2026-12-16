#!/usr/bin/python3 -I
"""Fixed operations for the Debian jetCI test host. Install root-owned."""
import fcntl
import ipaddress
import json
import os
from pathlib import Path
import re
import subprocess as sp
import sys
import tempfile

ROOT = Path('/etc/jetci-host')
RULES = ROOT / 'blocks.json'
ROUTES = ROOT / 'routes.json'
INCLUDE = Path('/etc/caddy/jetci-routes.conf')
CADDY = '/etc/caddy/Caddyfile'
UNITS = ('jetci', 'caddy', 'docker', 'containerd', 'ssh')
SYSTEMCTL = '/usr/bin/systemctl'


def run(*args, check=True):
    return sp.run(args, stdin=sp.DEVNULL, capture_output=True, timeout=8,
                  check=check, text=True, env={'PATH': '/usr/sbin:/usr/bin:/sbin:/bin'})


def save(path, text):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False, mode='w') as f:
        f.write(text)
        if path == INCLUDE:
            os.fchmod(f.fileno(), 0o644)
    os.replace(f.name, path)


def load(path):
    return json.loads(path.read_text()) if path.exists() else []


def rule(address, port, op):
    source = ipaddress.IPv4Address(address)
    if source.is_loopback or source.is_unspecified or source.is_multicast:
        raise ValueError()
    if type(port) is not int or not 1024 <= port <= 65535 or port in (7777, 8787):
        raise ValueError()
    return ['/usr/sbin/iptables', '-w', '3', op, 'INPUT', '-p', 'tcp', '-s', str(source),
            '--dport', str(port), '-m', 'comment', '--comment', 'jetci-managed', '-j', 'DROP']


def apply_rule(item, enabled):
    result = run(*rule(*item, '-C'), check=False)
    if result.returncode not in (0, 1):
        raise ValueError()
    if (result.returncode == 0) != enabled:
        run(*rule(*item, '-I' if enabled else '-D'))


def firewall(op, item):
    old = load(RULES)
    if op == 'block':
        if item in old or len(old) >= 64:
            raise ValueError()
        new = old + [item]
    else:
        if item not in old:
            raise ValueError()
        new = [r for r in old if r != item]
    apply_rule(item, op == 'block')
    try:
        save(RULES, json.dumps(new))
    except OSError:
        apply_rule(item, op != 'block')
        raise


def ports():
    projects = json.loads(Path('/opt/jetci/projects.json').read_text())
    return {'app': 18080, **{p['name']: p['port'] for p in projects}}


def render(routes):
    targets = ports()
    config = '# Managed by jetCI\n'
    for slug, project, seconds in routes:
        port = targets[project]
        if not re.fullmatch('[a-z][a-z0-9-]{0,30}', slug) or type(seconds) is not int or not 1 <= seconds <= 120:
            raise ValueError()
        if type(port) is not int or not 1024 <= port <= 65535 or port in (7777, 8787, 2019):
            raise ValueError()
        config += (f'handle_path /preview/{slug}/* {{\n'
                   f'  reverse_proxy 127.0.0.1:{port} {{\n'
                   f'    transport http {{\n      response_header_timeout {seconds}s\n    }}\n  }}\n}}\n')
    return config


def validate():
    run('/usr/sbin/runuser', '-u', 'caddy', '--', '/usr/bin/caddy', 'validate', '--config', CADDY)


def route(op, slug, project, seconds):
    old = load(ROUTES)
    new = [r for r in old if r[0] != slug]
    if op == 'route':
        new.append([slug, project, seconds])
    if len(new) > 32 or new == old or 'import /etc/caddy/jetci-routes.conf' not in Path(CADDY).read_text():
        raise ValueError()
    before = INCLUDE.read_text()
    save(INCLUDE, render(new))
    try:
        validate()
        run(SYSTEMCTL, 'reload', 'caddy.service')
        save(ROUTES, json.dumps(new))
    except Exception:
        save(INCLUDE, before)
        run(SYSTEMCTL, 'reload', 'caddy.service')
        raise


def dispatch(req):
    op = req['op']
    if op == 'restore':
        for item in load(RULES):
            apply_rule(item, True)
    elif op in ('block', 'unblock'):
        firewall(op, [req['address'], req['port']])
    elif op in ('route', 'unroute'):
        route(op, req['slug'], req.get('project'), req.get('seconds'))
    elif op == 'validate':
        validate()
    elif op == 'weight':
        unit, weight = req['unit'], req['weight']
        if unit not in ('jetci', 'caddy') or type(weight) is not int or not 10 <= weight <= 100:
            raise ValueError()
        run(SYSTEMCTL, 'set-property', '--runtime', unit + '.service', 'CPUWeight=' + str(weight))
    elif op == 'state':
        return dict(routes=load(ROUTES), blocks=load(RULES))
    elif op == 'journal' and req['unit'] in UNITS and req['lines'] in (25, 50, 100):
        os.execv('/usr/bin/journalctl', ['journalctl', '--no-pager', '-o', 'short-iso',
                                        '-u', req['unit'] + '.service', '-n', str(req['lines'])])
    else:
        raise ValueError()
    return {'ok': True}


if __name__ == '__main__':
    try:
        if len(sys.argv) != 2 or len(sys.argv[1]) > 1024:
            raise ValueError()
        with (ROOT / 'lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            print(json.dumps(dispatch(json.loads(sys.argv[1]))))
    except Exception:
        sys.exit(1)
