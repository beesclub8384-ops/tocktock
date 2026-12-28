import sys,numpy as np,warnings,time; warnings.filterwarnings('ignore')
import backtest as B, tunnel, core
from multiprocessing import Pool
import datetime as dt
d=[];x=dt.date(2006,1,2)
while x<=dt.date(2026,12,28):
    if x.weekday()<5:d.append(x.isoformat())
    x+=dt.timedelta(1)
D=np.array(d);T=len(D);Y=252
def mk(a):
    seed,i,mv,iv,mu=a; m=np.random.default_rng(seed).normal(0,mv,T); return np.exp(np.cumsum(m+np.random.default_rng(seed*100000+i+1).normal(mu,iv,T))+4)
def job(a):
    v=mk(a); f=np.full(T,np.nan); f[:-Y]=v[Y:]/v[:-Y]-1-B.COST
    L1,L2,up=B.past_lines(D,v); e=up&~np.isnan(f); S=[]
    for nm,L in (('lower',L1),('low',L2)):
        for i in B.signals(v,L,up):
            j=i+1
            if j<T and not np.isnan(f[j]): S.append((nm,j,f[j]>0,a[0]))
    return a[0],e,f>0,S
if __name__=='__main__':
    mv,iv,mu=map(float,sys.argv[1:4]); seeds=range(1,int(sys.argv[4])+1); n=int(sys.argv[5]); t=time.time()
    ym=np.array([s[:7] for s in D]); first=np.r_[False,ym[1:]!=ym[:-1]]; res={}
    with Pool() as z: R=z.map(job,[(s,i,mv,iv,mu) for s in seeds for i in range(n)],chunksize=4)
    per={'lower':[],'low':[]}
    for s in seeds:
        Q=[r for r in R if r[0]==s]; E=np.array([q[1] for q in Q]);F=np.array([q[2] for q in Q])
        day=(E&F).sum(0)/np.maximum(E.sum(0),1); cnt=E.sum(0)
        M={m:( (E&F)[:,(ym==m)&first].sum()/max(1,E[:,(ym==m)&first].sum()),E[:,(ym==m)&first].sum()) for m in set(ym)}
        for nm in per:
            z=[(q[1],q[2]) for r in Q for q in r[3] if q[0]==nm and M[ym[q[1]]][1]>=10 and cnt[q[1]]>=10]
            if z: per[nm].append((len(z),np.mean([b-M[ym[j]][0] for j,b in z]),np.mean([b-day[j] for j,b in z])))
    for nm,p in per.items():
        p=np.array(p);w=p[:,0]; k=p[:,1]-p[:,2]; print('RESULT',sys.argv[1:4],nm,'짝지은 차이(첫날-같은날)',round(np.average(k,weights=w),4),'±',round(k.std(ddof=1)/len(k)**.5*1.96,4),'매수',int(w.sum()),'같은 달 첫날 비교 diff',round(np.average(p[:,1],weights=w),4),'±',round(p[:,1].std(ddof=1)/len(p)**.5*1.96,4),'같은 날 비교',round(np.average(p[:,2],weights=w),4),'±',round(p[:,2].std(ddof=1)/len(p)**.5*1.96,4),flush=True)
    print(round(time.time()-t))
