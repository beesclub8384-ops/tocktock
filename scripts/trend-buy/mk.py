import numpy as np,pickle,sys,datetime as dt
# argv: out seed nstocks beta_vol idio drift
out,seed,N,mv,iv=sys.argv[1],int(sys.argv[2]),int(sys.argv[3]),float(sys.argv[4]),float(sys.argv[5])
g=np.random.default_rng(seed); d=[];x=dt.date(2009,1,5)
while x<=dt.date(2026,12,28):
    if x.weekday()<5:d.append(x.isoformat())
    x+=dt.timedelta(1)
T=len(d);mk=g.normal(0,mv,T);got=[]
for i in range(N):
    y=np.cumsum(mk+g.normal(0,iv,T))+4; k=0 if i%4<2 else int(g.integers(0,T//2))
    got.append((dict(symbol=f'S{i}',market='US' if i%2 else 'KOSPI',name='x'),(d[k:],np.exp(y[k:]).tolist(),[1.]*(T-k))))
pickle.dump(dict(got=got,calm=frozenset(),ref={},today='2026-12-28'),open(out,'wb'))
