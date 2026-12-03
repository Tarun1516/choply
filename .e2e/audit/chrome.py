import re, pathlib
root = pathlib.Path('/home/tarun/choply/apps/mobile')
bad = []
for f in (root/'app').rglob('*.tsx'):
    if '_layout' in f.name or f.name.startswith('+') or '(auth)' in str(f) or '/components/' in str(f):
        continue
    s = f.read_text(errors='ignore')
    screens = len(re.findall(r'<Screen\b', s))
    bars = len(re.findall(r'<ChoplyTopBar\b', s))
    if screens == 0 and bars == 0 and f.name not in ('index.tsx','language.tsx','share-intent.tsx'):
        bad.append((f, 'no chrome and no Screen'))
        continue
    if screens > bars:
        bad.append((f, f'{screens} <Screen> vs {bars} bar(s) — a branch is missing the bar'))
    # A bar owns the safe-area inset; a Screen that also pads doubles it.
    for m in re.finditer(r'<Screen(?![^>]*topInset=\{false\})[^>]*>', s):
        if bars:
            bad.append((f, 'Screen pads the status bar too — bar + inset double-pad'))
            break
print('FLAGGED=%d' % len(bad))
for f, why in bad:
    print('  %-48s %s' % (str(f).replace(str(root)+'/',''), why))
