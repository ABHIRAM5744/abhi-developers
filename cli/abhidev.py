#!/usr/bin/env python3
"""abhidev — agent-native command line for the Abhi Developers website (CLI-Anything conventions).

Every command prints a readable table, or JSON with --json. Run with no command for an interactive shell.
Talks to the site's API with a personal token (Admin -> Integrations -> Agent CLI tokens). Standard library only.

  python cli/abhidev.py config --url http://localhost:8080 --token adk_...
  python cli/abhidev.py status
  python cli/abhidev.py leads --grade Hot --json
"""
import argparse, json, os, shlex, subprocess, sys, urllib.error, urllib.parse, urllib.request
from pathlib import Path

CONF = Path(os.environ.get('ABHIDEV_HOME', Path.home() / '.abhidev')) / 'config.json'
ROOT = Path(__file__).resolve().parent.parent

def conf():
    c = json.loads(CONF.read_text()) if CONF.exists() else {}
    c['url'] = os.environ.get('ABHIDEV_URL', c.get('url', 'http://localhost:8080')).rstrip('/')
    c['token'] = os.environ.get('ABHIDEV_TOKEN', c.get('token', ''))
    return c

class Fail(Exception): pass

def api(path, body=None, method=None, raw=False):
    c = conf()
    req = urllib.request.Request(c['url'] + path, method=method or ('POST' if body is not None else 'GET'),
                                 data=json.dumps(body).encode() if body is not None else None,
                                 headers={'Content-Type': 'application/json', 'Authorization': 'Bearer ' + c['token'], 'User-Agent': 'abhidev-cli/1'})
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            data = r.read()
            return data if raw else json.loads(data or b'null')
    except urllib.error.HTTPError as e:
        try: msg = json.loads(e.read()).get('error')
        except Exception: msg = None
        raise Fail(f'{e.code}: {msg or e.reason}' + (' (run: abhidev config --token ...)' if e.code == 401 else ''))
    except urllib.error.URLError as e:
        raise Fail(f'cannot reach {c["url"]}: {e.reason} (is the site running? start.bat)')

def money(n): return '₹' + f'{round(n or 0):,}'

def table(rows, cols):
    if not rows: print('(none)'); return
    w = {k: max(len(h), *(len(str(r.get(k, ''))[:60]) for r in rows)) for k, h in cols}
    print('  '.join(h.ljust(w[k]) for k, h in cols)); print('  '.join('-' * w[k] for k, _ in cols))
    for r in rows: print('  '.join(str(r.get(k, ''))[:60].ljust(w[k]) for k, _ in cols))

def out(a, data, render):
    if a.json: print(json.dumps(data, indent=1, ensure_ascii=False, default=str))
    else: render(data)

def find_by_ref(listing, ref):
    hit = [x for x in listing if x.get('ref', '').lower() == ref.lower() or x.get('id') == ref]
    if not hit: raise Fail(f'not found: {ref}')
    return hit[0]

# ---------------- commands ----------------
def c_config(a):
    c = json.loads(CONF.read_text()) if CONF.exists() else {}
    if a.url: c['url'] = a.url.rstrip('/')
    if a.token: c['token'] = a.token
    CONF.parent.mkdir(parents=True, exist_ok=True); CONF.write_text(json.dumps(c))
    try: os.chmod(CONF, 0o600)
    except OSError: pass
    out(a, {'url': c.get('url'), 'token': bool(c.get('token')), 'file': str(CONF)}, lambda d: print(f"saved {d['file']}  url={d['url']}  token={'set' if d['token'] else 'missing'}"))

def c_whoami(a): out(a, api('/api/admin/whoami'), lambda d: print(f"{d['name']} <{d['email']}> {d['role']} via {d['via']} at {d['site']}"))

def c_status(a):
    d = api('/api/agency/overview')
    def r(d):
        t = d['totals']; print(f"AI mode: {d['ai']['mode']}" + (f" ({', '.join(d['ai']['models'])})" if d['ai']['models'] else ''))
        table([{'k': k, 'v': money(v) if k == 'pipeline' else v} for k, v in t.items()], [('k', 'metric'), ('v', 'value')])
        print('\nRecent agent runs:'); table([{'w': j['workflow'], 's': j['status'], 'at': j['startedAt'][:16]} for j in d['jobs'][:8]], [('w', 'workflow'), ('s', 'status'), ('at', 'started')])
    out(a, d, r)

def c_leads(a):
    d = api('/api/admin/leads')['leads']
    d = [x for x in d if (not a.grade or (x.get('lead') or {}).get('grade', '').lower() == a.grade.lower()) and (not a.status or x['status'] == a.status)][:a.limit]
    out(a, d, lambda d: table([{'ref': x.get('ref', ''), 'score': (x.get('lead') or {}).get('score', ''), 'grade': (x.get('lead') or {}).get('grade', ''), 'name': x['name'], 'status': x['status'], 'next': (x.get('lead') or {}).get('nextAction', '')} for x in d],
        [('ref', 'ref'), ('score', 'score'), ('grade', 'grade'), ('name', 'name'), ('status', 'stage'), ('next', 'next step')]))

def c_lead(a):
    x = find_by_ref(api('/api/admin/leads')['leads'], a.ref)
    out(a, x, lambda x: print(json.dumps({k: x.get(k) for k in ['ref', 'name', 'email', 'phone', 'company', 'sector', 'budget', 'timeline', 'status', 'source', 'message']}, indent=1, ensure_ascii=False) + f"\nscore {(x.get('lead') or {}).get('score')} {(x.get('lead') or {}).get('grade')}: {(x.get('lead') or {}).get('nextAction')}"))

def c_proposals(a):
    d = api('/api/agency/proposals')
    out(a, d, lambda d: table([{'ref': p['ref'], 'title': p['title'], 'client': p['client']['name'], 'price': money(p['expected']), 'status': p['status'], 'text': p['textSource']['kind']} for p in d],
        [('ref', 'ref'), ('title', 'project'), ('client', 'client'), ('price', 'price'), ('status', 'status'), ('text', 'text by')]))

def c_proposal(a):
    p = find_by_ref(api('/api/agency/proposals'), a.ref)
    if a.action == 'show': return out(a, api('/api/agency/proposals/' + p['id']), lambda d: print(f"{d['ref']} {d['title']} [{d['status']}]\n{d['sections']['overview']}\n\n{money(d['estimate']['min'])}-{money(d['estimate']['max'])}, {d['estimate']['durationLabel']}\nlink: {d['link']}"))
    if a.action == 'pdf':
        f = Path(a.out or f"{p['ref']}.pdf"); f.write_bytes(api(f"/api/agency/proposals/{p['id']}/pdf", raw=True)); return out(a, {'saved': str(f)}, lambda d: print('saved', d['saved']))
    if a.action in ('approve', 'reject', 'regenerate'):
        if a.action == 'approve' and not a.yes: raise Fail('approving makes the price visible to the client; add --yes to confirm')
        d = api('/api/agency/proposals/' + p['id'], {'action': a.action}, 'PUT'); return out(a, {'ref': d['ref'], 'status': d['status']}, lambda d: print(d['ref'], '->', d['status']))
    raise Fail('action: show | pdf | approve | reject | regenerate')

def c_estimate(a):
    d = api('/api/agency/estimate-preview', {'text': a.text}); e = d['estimate']
    out(a, d, lambda d: (print(f"{e['typeLabel']}: {money(e['min'])} - {money(e['max'])} (expected {money(e['expected'])}), {e['durationLabel']}, {e['totalHours']} h, confidence {e['confidence']}%"),
        table([{'p': x['label'], 'h': x['hours'], 'c': money(x['cost'])} for x in e['phases'] if x['hours']], [('p', 'phase'), ('h', 'hours'), ('c', 'cost')]),
        print('packages: ' + ', '.join(f"{p['label']} {money(p['price'])}" for p in e['packages']))))

def c_followups(a):
    import datetime as dt
    d = api('/api/agency/followups'); now = dt.datetime.now(dt.timezone.utc).isoformat()
    d = [f for f in d if f['status'] == 'pending' and (not a.due or f['dueAt'] <= now)]
    out(a, d, lambda d: table([{'due': f['dueAt'][:16], 'lead': (f.get('lead') or {}).get('name', ''), 'why': f['reason'], 'draft': 'yes' if f.get('draft') else ''} for f in d], [('due', 'due'), ('lead', 'lead'), ('why', 'reason'), ('draft', 'draft')]))

def c_meetings(a):
    d = [m for m in api('/api/agency/meetings') if a.all or m['status'] in ('requested', 'confirmed')]
    out(a, d, lambda d: table([{'when': m['start'][:16].replace('T', ' ') + 'Z', 'who': m['name'], 'what': m['purpose'], 's': m['status']} for m in d], [('when', 'when (UTC)'), ('who', 'who'), ('what', 'purpose'), ('s', 'status')]))

def c_projects(a):
    d = api('/api/projects')
    out(a, d, lambda d: table([{'t': p['title'], 'cat': p.get('category', ''), 'slug': p.get('slug', p.get('id', ''))} for p in d], [('t', 'title'), ('cat', 'category'), ('slug', 'id')]))

def c_discover(a):
    d = api('/api/agency/discovery', {'category': a.category, 'city': a.city, 'limit': a.limit, 'checkSites': a.check_sites})
    out(a, d, lambda d: print(d.get('message'), '\nThen: abhidev prospects'))

def c_prospects(a):
    d = [p for p in api('/api/agency/prospects') if p['status'] != 'dismissed'][:a.limit]
    out(a, d, lambda d: table([{'s': p['score'], 'n': p['name'], 'c': p.get('city', ''), 'w': p.get('website') or '-', 'why': '; '.join(p['reasons'][:2])} for p in d], [('s', 'score'), ('n', 'business'), ('c', 'city'), ('w', 'website'), ('why', 'why')]))

def c_ai(a):
    if a.test:
        d = api('/api/agency/ai/test', {'agent': a.test}); return out(a, d, lambda d: print(f"{'ok' if d['ok'] else 'no AI, rules would answer'} [{d['source']['provider']} {d['source'].get('model') or ''}] {d.get('text') or ''}"))
    d = api('/api/agency/ai/status?force=1')
    out(a, d, lambda d: (print(f"mode: {d['mode']}  order: {' > '.join(d['order'])} > rules"), print(f"ollama: {'connected' if d['ollama']['reachable'] else d['ollama']['error']}"),
        table([{'a': k, 'm': v or 'rules'} for k, v in d['ollama']['picks'].items()], [('a', 'agent'), ('m', 'model')]), print(f"hosted: {d['hosted']['kind'] or 'off'} key={'set' if d['hosted']['keySet'] else 'none'}")))

def c_pricing(a):
    d = api('/api/agency/settings/pricing')['pricing']
    if a.rate:
        if not a.yes: raise Fail('changing the hourly rate changes every estimate; add --yes to confirm')
        d['hourlyRate'] = a.rate; d = api('/api/agency/settings/pricing', {'pricing': d}, 'PUT')['pricing']
    out(a, d, lambda d: print(f"rate {d['symbol']}{d['hourlyRate']}/h, minimum {money(d['minimumCharge'])}, contingency {d['contingencyPct']}%, tax {d['taxPct']}%, {d['hoursPerWeek']} h/week"))

def c_export(a):
    r = subprocess.run(['node', 'server.js', '--export-public'], cwd=ROOT, capture_output=True, text=True)
    out(a, {'ok': r.returncode == 0, 'output': r.stdout.strip() or r.stderr.strip()}, lambda d: print(d['output']))
    if r.returncode: raise Fail('export failed')

def c_deploy(a):
    """Export public content, commit and push. GitHub Actions tests it; Render deploys when the tests pass."""
    if not a.yes: raise Fail('this publishes to GitHub and the live site; add --yes to confirm')
    c_export(argparse.Namespace(json=False))
    git = lambda *x: subprocess.run(['git', *x], cwd=ROOT, capture_output=True, text=True)
    git('add', '-A'); staged = git('diff', '--cached', '--name-only').stdout.split()
    bad = [f for f in staged if f == '.env' or f.startswith('data/') or f.endswith('.enc')]
    if bad: git('reset', '-q'); raise Fail('refusing: private files staged: ' + ', '.join(bad))
    if not staged: return out(a, {'pushed': False, 'reason': 'nothing changed'}, lambda d: print('nothing changed'))
    git('commit', '-q', '-m', a.message or 'Update from abhidev CLI'); p = git('push', '-q', 'origin', 'main')
    if p.returncode: raise Fail('push failed: ' + p.stderr.strip()[-300:])
    out(a, {'pushed': True, 'files': len(staged), 'commit': git('log', '-1', '--format=%h %s').stdout.strip()}, lambda d: print(f"pushed {d['files']} files: {d['commit']}\nGitHub Actions runs the tests; Render deploys if they pass."))

# ---------------- parser / REPL ----------------
def parser():
    p = argparse.ArgumentParser(prog='abhidev', description='Agent-native CLI for the Abhi Developers website')
    p.add_argument('--json', action='store_true', help='machine-readable output')
    s = p.add_subparsers(dest='cmd')
    def add(name, fn, help, *args):
        x = s.add_parser(name, help=help); x.set_defaults(fn=fn); x.add_argument('--json', action='store_true', default=argparse.SUPPRESS)
        for a, kw in args: x.add_argument(*a, **kw)
    add('config', c_config, 'save site URL and API token', (['--url'], {}), (['--token'], {}))
    add('whoami', c_whoami, 'check the token')
    add('status', c_status, 'KPIs, AI mode and recent agent runs')
    add('leads', c_leads, 'list leads by score', (['--grade'], {'help': 'Hot|Warm|Cold'}), (['--status'], {}), (['--limit'], {'type': int, 'default': 30}))
    add('lead', c_lead, 'show one lead', (['ref'], {}))
    add('proposals', c_proposals, 'list proposals')
    add('proposal', c_proposal, 'show | pdf | approve | reject | regenerate', (['action'], {}), (['ref'], {}), (['--out'], {}), (['--yes'], {'action': 'store_true'}))
    add('estimate', c_estimate, 'price a project description with the pricing rules', (['text'], {}))
    add('followups', c_followups, 'pending follow-ups', (['--due'], {'action': 'store_true'}))
    add('meetings', c_meetings, 'upcoming meetings', (['--all'], {'action': 'store_true'}))
    add('projects', c_projects, 'published portfolio projects')
    add('discover', c_discover, 'research local businesses (OpenStreetMap)', (['--category'], {'required': True}), (['--city'], {'required': True}), (['--limit'], {'type': int, 'default': 20}), (['--check-sites'], {'action': 'store_true'}))
    add('prospects', c_prospects, 'researched prospects by score', (['--limit'], {'type': int, 'default': 30}))
    add('ai', c_ai, 'AI provider status, or --test AGENT', (['--test'], {}))
    add('pricing', c_pricing, 'show pricing, or --rate N --yes', (['--rate'], {'type': int}), (['--yes'], {'action': 'store_true'}))
    add('export-public', c_export, 'write seed/public-content.json (local only)')
    add('deploy', c_deploy, 'export + commit + push (local only)', (['--message', '-m'], {}), (['--yes'], {'action': 'store_true'}))
    return p

def run(argv):
    p = parser(); a = p.parse_args(argv)
    if not getattr(a, 'fn', None): p.print_help(); return 0
    try: a.fn(a); return 0
    except Fail as e:
        print(json.dumps({'error': str(e)}) if a.json else f'error: {e}', file=sys.stderr); return 1

def repl():
    print(f"abhidev — {conf()['url']}  (help, quit)")
    while True:
        try: line = input('abhidev> ').strip()
        except (EOFError, KeyboardInterrupt): print(); return 0
        if line in ('quit', 'exit'): return 0
        if line in ('help', '?'): parser().print_help(); continue
        if line: run(shlex.split(line))

if __name__ == '__main__':
    try:
        import signal; signal.signal(signal.SIGPIPE, signal.SIG_DFL)  # quiet when piped to head
    except (AttributeError, ValueError): pass
    if hasattr(sys.stdout, 'reconfigure'): sys.stdout.reconfigure(encoding='utf-8')
    sys.exit(repl() if len(sys.argv) == 1 and sys.stdin.isatty() else run(sys.argv[1:]))
