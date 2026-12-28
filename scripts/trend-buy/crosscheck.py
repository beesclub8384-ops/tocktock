# -*- coding: utf-8 -*-
"""독립 검산: 실제 종목 전체. 합계만 출력한다"""
import sys,pickle,json,time,math,datetime as dt,random,numpy as np
from collections import Counter
from multiprocessing import Pool
import core,tunnel,own
P=pickle.load(open(sys.argv[1],'rb')); T0=time.time(); LIMIT=float(sys.argv[2])*60
def monday(s): d=dt.date.fromisoformat(s); return d-dt.timedelta(days=d.weekday())
def one(a):
    k,(u,p)=a; s,m=u['symbol'],u['market']; r={}
    if time.time()-T0>LIMIT: return s,m,dict(timeout=1)
    calm=P['calm'] if m!='US' else frozenset(); ref=P['ref'].get(s)
    try:
        o=core.analyze(s,m,*p,P['today'],calm,ref)
        json.loads(json.dumps(o,allow_nan=False))
        if o['hold']: return s,m,{'hold_'+o['hold']:1}
        d=np.array(p[0]);v=np.array(p[1],float);w=np.nan_to_num(np.array(p[2],float));ok=v>0
        d,v,w,_,_=core.repair(s,m,d[ok],v[ok],w[ok],calm,ref); i=core.trim(s,m,d,v,w,calm)[0]; d,v=d[i:],v[i:]
        td=dt.date.fromisoformat(P['today']); wk={}
        for a_,b_ in zip(d,v): wk[monday(str(a_))]=(str(a_),b_)
        lim=monday(P['today'])+dt.timedelta(days=7 if td.weekday()>=5 else 0)
        ks=sorted(q for q in wk if q<lim); m0=ks[0]; x=[(q-m0).days//7 for q in ks]; y=np.log([wk[q][1] for q in ks])
        r['weekend_bad']=int(o['weekEnd']!=wk[ks[-1]][0] or o['w0']!=str(m0))
        # 화면 값: 세 점으로 직접 그은 선을 마지막 날짜의 주에서 읽는다
        X=lambda q:(monday(q[0])-m0).days//7; W=(monday(o['date'])-m0).days//7
        sl=(math.log(o['p2'][1])-math.log(o['p1'][1]))/(X(o['p2'])-X(o['p1']))
        at=lambda q:q[1]*math.exp(sl*(W-X(q)))
        A,B=(o['upper'],o['lower']) if o['base']=='upper' else (o['lower'],o['upper'])
        r['value_bad']=int(abs(at(o['p1'])/A-1)>1e-6 or abs(at(o['p3'])/B-1)>1e-6 or (o['p4'] is not None and abs(at(o['p4'])/o['low']-1)>1e-6) or (o['p4'] is None)!=(o['low'] is None))
        r['price_scale_bad']=int(abs(o['price']/v[-1]-1)>1e-9)
        f=tunnel.fit(y,np.array(x,float)); r['refit_differs']=int(f is None or f['count']!=o['count'] or len(f['td'])!=o['nd'])
        pv=np.zeros(len(y),int)
        for a_,b_ in own.ziglog(y): pv[a_]=b_
        full=k<int(sys.argv[3])
        if full: r['brute']=1; r.update(own.compare(x,y,f))
        else:
            ft,_=own.freetop(x,y,pv,yr=52.18); keep=own.solve; own.solve=lambda *a,**k:(f['count'],None) if f['count']==ft else keep(*a,**k)
            try: r.update(own.compare(x,y,f)); r['proved_by_free']=int(f['count']==ft)
            finally: own.solve=keep
        z=own.zig(np.exp(y)); r['zig10down_differs']=int(len(z)!=int((pv!=0).sum()))
        if z and k<400:
            q=np.zeros(len(y),int)
            for a_,b_ in z:q[a_]=b_
            n2=own.solve(x,y,q,yr=52.18)[0]; r['z10_n']=1; r['z10_count_differs']=int(n2!=f['count'])
        r['state_'+o['state']]=1
    except Exception as e: r['error']=1; r['why']=repr(e)[:120]
    return s,m,r
if __name__=='__main__':
    G=list(P["got"]); random.Random(1).shuffle(G); C={'KR':Counter(),'US':Counter()}; H=Counter(); bad=[]
    with Pool() as z:
        for n,(s,m,r) in enumerate(z.imap_unordered(one,list(enumerate(G)),chunksize=1)):
            for a,b in r.items(): C['US' if m=='US' else 'KR'][a]+=b if isinstance(b,(int,np.integer)) else 1
            if 'diff' in r: H[int(r['diff'])]+=1
            B={a:int(b) if isinstance(b,(int,np.integer)) else b for a,b in r.items() if a in('less','more','top_low','top_high','touch_bad','anchor_bad','low_bad','sum_bad','slope_bad','error','why','author_none','own_none','weekend_bad','value_bad','price_scale_bad','refit_differs') and b}
            if B: bad.append((s,B,int(r.get('diff',0))))
            if n%300==0: print(n,len(G),round(time.time()-T0),flush=True)
    for a in C: print('RESULT',a,json.dumps({k:int(v) for k,v in C[a].items()}))
    print('RESULT 차이 분포(내 최댓값-저자)',dict(H)); print('RESULT 문제',len(bad),bad[:60]); print('RESULT 초',round(time.time()-T0))
