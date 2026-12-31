# -*- coding: utf-8 -*-
"""보관함과 파일을 바로 주고받는다. 톡톡 서버(Vercel)는 몇 시간짜리 주소만 내준다.

왜: 파일이 Vercel 을 지나가면 무료 전송량(월 10GB)을 다 쓴다. 2026-12-27~30 에 이 작업이 11GB 를 써서 넘었다.
⚠ 주소를 아는 사람은 비공개 파일을 읽을 수 있고 이 저장소의 실행 기록은 공개다. 주소나 requests 오류 문구를 절대 출력하지 않는다.
한 번 받은 하루치·과거 파일은 이 실행 동안 디스크에 두고 다시 받지 않는다(이어 붙이기와 검사가 같은 원본을 읽는다).
"""
import os, tempfile, threading, time
import requests

CACHE = os.path.join(os.environ.get("RUNNER_TEMP") or tempfile.gettempdir(), "price-files")
KEEP = ("day", "history")          # 이 실행 중에 바뀌지 않는 것만 디스크에 둔다
LINKS = {}                          # {(시장, 종류, 이름): (주소, 받은 때)}
AGE = 5 * 3600
LOCAL = threading.local()

def _http():
    if not hasattr(LOCAL, "s"): LOCAL.s = requests.Session()
    return LOCAL.s

def _ask(ask, body):
    r = ask(body).get("links")
    if r is None: raise RuntimeError("서버가 주소를 주지 않음")
    return r

def prime(ask, m, kind, names):
    """주소를 한꺼번에 받아 둔다. ask 는 서버에 묻는 함수(server 또는 send)"""
    need = [n for n in names if not (kind in KEEP and os.path.exists(_file(m, kind, n)))]
    for i in range(0, len(need), 100):
        for n, u in _ask(ask, dict(op="links", market=m, kind=kind, names=need[i:i + 100])).items(): LINKS[m, kind, n] = (u, time.time())

def _file(m, kind, n): return os.path.join(CACHE, f"{m}_{kind}", n)

def fetch(ask, m, kind, n):
    """파일 내용(눌러 담은 그대로). 없으면 None"""
    p = _file(m, kind, n)
    if kind in KEEP and os.path.exists(p): return open(p, "rb").read()
    why = ""
    for k in range(5):
        u = LINKS.get((m, kind, n))
        if not u or time.time() - u[1] > AGE:
            u = _ask(ask, dict(op="links", market=m, kind=kind, names=[n])).get(n)
            if not u: return None
            u = LINKS[m, kind, n] = (u, time.time())
        try:
            r = _http().get(u[0], timeout=60)
            if r.status_code == 200:
                size = r.headers.get("Content-Length")
                if size and not r.headers.get("Content-Encoding") and int(size) != len(r.content): why = "받다가 끊김"
                else:
                    if kind in KEEP:
                        os.makedirs(os.path.dirname(p), exist_ok=True); t = f"{p}.{threading.get_ident()}"
                        with open(t, "wb") as f: f.write(r.content)
                        os.replace(t, p)
                    return r.content
            else: why = str(r.status_code); LINKS.pop((m, kind, n), None)
        except requests.RequestException as e: why = type(e).__name__
        time.sleep(2 * (k + 1))
    raise RuntimeError(f"보관함 읽기 실패 {m} {kind} {n}: {why}")

def store(ask, m, kind, files, mime):
    """files {이름: 내용}. 하나라도 못 올리면 멈춘다(장부는 그 뒤에 적으므로 앞선 상태가 남는다)"""
    from concurrent.futures import ThreadPoolExecutor
    names = list(files)
    for i in range(0, len(names), 100):
        L = _ask(ask, dict(op="uploads", market=m, kind=kind, names=names[i:i + 100]))
        def one(n):
            why = ""
            for k in range(5):
                try:
                    r = _http().put(L[n], data=files[n], headers={"Content-Type": mime, "Cache-Control": "max-age=0", "x-upsert": "true"}, timeout=120)
                    if r.status_code == 200: return
                    why = str(r.status_code)
                except requests.RequestException as e: why = type(e).__name__
                time.sleep(2 * (k + 1))
            raise RuntimeError(f"보관함 저장 실패 {m} {kind} {n}: {why}")
        with ThreadPoolExecutor(6) as z: list(z.map(one, names[i:i + 100]))
