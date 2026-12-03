import re, pathlib
root = pathlib.Path('/home/tarun/choply')
calls = {}
for f in (root/'apps/mobile').rglob('*.ts*'):
    if 'node_modules' in str(f): continue
    s = f.read_text(errors='ignore')
    for m in re.finditer(r"api\.(?:get|post|put|patch|del)(?:<[^>]*>)?\(\s*[`'\"]([^`'\"]+)", s):
        c = re.sub(r'\$\{[^}]*\}', 'X', m.group(1)).split('?')[0].strip()
        if c.startswith('/'):
            calls.setdefault(c, set()).add(f.name)
verbs, prefixes = [], set()
for f in (root/'apps/api/src').rglob('*.ts'):
    if '/__tests__/' in str(f): continue
    s = f.read_text(errors='ignore')
    prefixes |= set(re.findall(r"\.route\(\s*['\"]([^'\"]+)['\"]", s))
    verbs += [(m.group(1).upper(), m.group(2)) for m in re.finditer(r"\.(get|post|put|patch|delete)\(\s*['\"]([^'\"]+)['\"]", s)]

def resolve(call):
    segs = [x for x in call.split('/') if x]
    if not segs: return False
    head = '/' + segs[0]
    for verb, path in verbs:
        for pre in prefixes | {''}:
            full = (pre.rstrip('/') + '/' + path.lstrip('/'))
            fsegs = [x for x in full.split('/') if x]
            if not fsegs or fsegs[0] != segs[0]: continue
            # segment-count aware: static segments must match, ':x' matches any
            ok = True
            for i, fs in enumerate(fsegs):
                if i >= len(segs): break
                if fs.startswith(':'): continue
                if fs != segs[i]: ok = False; break
            if ok: return True
    return False

missing = {c: f for c, f in calls.items() if not resolve(c)}
print('CALLS=%d  ROUTES=%d  UNRESOLVED=%d' % (len(calls), len(verbs), len(missing)))
for c in sorted(missing):
    print('  %-46s %s' % (c, ','.join(sorted(missing[c]))[:44]))
