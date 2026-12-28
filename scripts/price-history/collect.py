import requests,json,re
H={'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130 Safari/537.36','Accept':'application/json, text/plain, */*'}
def g(u,**k):
    try:
        r=requests.get(u,headers=H,timeout=30,**k); return r
    except Exception as e: print('ERR',u,repr(e)[:150])
def cnt(r):
    if r is None: return
    try:
        for n in r.json()['nodes']:
            V=n.get('data') if n else None
            if V and isinstance(V[0],dict) and 'props' in V[0]: return [V[i].get('date') if False else (V[V[i]['date']],V[V[i]['symbol']]) for i in V[V[0]['data']]][:1],len(V[V[0]['data']]),list(V[0].keys()),json.dumps(V[V[0]['props']])[:300]
    except Exception as e: return repr(e)[:100],r.status_code,r.text[:200]
b='https://stockanalysis.com/actions/splits/2025/__data.json'
for q in ('','?page=2','?p=2','?offset=50','?x-sveltekit-invalidated=001&p=2','?p=2&x-sveltekit-invalidated=01'): print('SA',q,cnt(g(b+q)))
h=g('https://stockanalysis.com/actions/splits/2025/?p=2')
if h is not None: print('HTML',h.status_code,len(h.text),h.text.count('/stocks/'),sorted(set(re.findall(r'/api/[\w/\-.?=&]+|page=\d+|\?p=\d+',h.text)))[:20], re.findall(r'<nav[^>]*>.{0,600}',h.text)[-1:])
for u in ('https://stockanalysis.com/api/actions/splits/2025?p=2','https://api.stockanalysis.com/api/actions/splits/2025?p=2','https://stockanalysis.com/actions/splits/2025/2/','https://stockanalysis.com/actions/splits/2025-03/'):
    r=g(u); print('API',u,r is not None and (r.status_code,r.text[:150]))
for d in ('2025-03-10','2024-06-10','2018-06-11','2012-05-07'):
    r=g('https://api.nasdaq.com/api/calendar/splits?date='+d); print('NDQ',d,r is not None and (r.status_code,r.text.count('"symbol"'),r.text[:500]))
