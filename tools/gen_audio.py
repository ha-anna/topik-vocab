"""Record every deck word, collocation and example sentence with Microsoft Edge's Korean neural voice.

Usage (from the topik-vocab folder):
    python3 -m venv .ttsenv && .ttsenv/bin/pip install edge-tts
    .ttsenv/bin/python tools/gen_audio.py            # only makes missing files
    .ttsenv/bin/python tools/gen_audio.py --force    # re-record everything

Writes audio/w/<order>.mp3 (word), audio/c/<order>.mp3 (collocation), audio/e/<order>.mp3 (example),
where <order> is the CSV's `order` column. app.js maps text -> file the same way.
"""
import asyncio, csv, os, re, sys
import edge_tts

VOICE = 'ko-KR-SunHiNeural'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'audio')
FORCE = '--force' in sys.argv

def clean(t):
    return re.sub(r'[\[\]]', '', t or '').strip()

def jobs():
    with open(os.path.join(ROOT, 'words.csv'), encoding='utf-8-sig') as f:
        for r in csv.DictReader(f):
            o = r['order'].strip()
            for kind, text in (('w', r['word']), ('c', r['collocation']), ('e', r['example_ko'])):
                text = clean(text)
                if text:
                    yield os.path.join(OUT, kind, f'{o}.mp3'), text

async def one(sem, path, text, stats):
    if not FORCE and os.path.exists(path) and os.path.getsize(path) > 0:
        stats['skip'] += 1; return
    async with sem:
        for attempt in range(4):
            try:
                tmp = path + '.part'
                await edge_tts.Communicate(text, VOICE).save(tmp)
                os.replace(tmp, path); stats['ok'] += 1; break
            except Exception as e:
                if attempt == 3: stats['fail'].append((path, text, repr(e)))
                await asyncio.sleep(1.5 * (attempt + 1))
    done = stats['ok'] + len(stats['fail'])
    if done % 100 == 0: print(f"  {done} recorded…", flush=True)

async def main():
    for k in 'wce': os.makedirs(os.path.join(OUT, k), exist_ok=True)
    todo = list(jobs()); sem = asyncio.Semaphore(8)
    stats = {'ok': 0, 'skip': 0, 'fail': []}
    print(f'{len(todo)} clips, voice {VOICE}')
    await asyncio.gather(*(one(sem, p, t, stats) for p, t in todo))
    print(f"recorded {stats['ok']}, already there {stats['skip']}, failed {len(stats['fail'])}")
    for p, t, e in stats['fail'][:20]: print('  FAIL', os.path.relpath(p, ROOT), t, e)

asyncio.run(main())
