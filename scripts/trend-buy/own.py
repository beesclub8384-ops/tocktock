import ctypes,numpy as np,math,os,datetime as dt
D=os.path.dirname(os.path.abspath(__file__)); lib=ctypes.CDLL(D+'/libown.so')
P=ctypes.POINTER
def zig(p,r=0.10):
    """confirmed turning points only: list of (idx,-1/1)"""
    out=[];hi=lo=0;d=0
    for i,v in enumerate(p):
        if d==0:
            if v>p[hi]:hi=i
            if v<p[lo]:lo=i
            if v>=p[lo]*(1+r): out.append((lo,-1));d=1;hi=i
            elif v<=p[hi]*(1-r): out.append((hi,1));d=-1;lo=i
        elif d==1:
            if v>p[hi]:hi=i
            elif v<=p[hi]*(1-r): out.append((hi,1));d=-1;lo=i
        else:
            if v<p[lo]:lo=i
            elif v>=p[lo]*(1+r): out.append((lo,-1));d=1;hi=i
    return out
def solve(x,y,piv,yr=365.25/7,tol=.03,gap=.06,pivonly=0,minx=104):
    x=np.asarray(x,float);y=np.asarray(y,float);piv=np.asarray(piv,np.int32);out=np.zeros(8)
    f=lambda a,t:a.ctypes.data_as(P(t))
    n=lib.own(len(x),f(x,ctypes.c_double),f(y,ctypes.c_double),f(piv,ctypes.c_int),ctypes.c_double(tol),ctypes.c_double(gap),ctypes.c_double(math.log(.5)/yr),ctypes.c_double(math.log(2)/yr),ctypes.c_double(minx),pivonly,f(out,ctypes.c_double))
    return n,out
def lowline(x,y,piv,s,o,tol=.03,gap=.06):
    r=np.asarray(y)-s*np.asarray(x,float); L=r[np.asarray(piv)==-1]; c=L[L<o-gap]
    return max(((int((abs(L-q)<=tol).sum()),q) for q in c),default=None)
def freetop(x,y,piv,yr=365.25/7,tol=.03,gap=.06):
    x=np.asarray(x,float);y=np.asarray(y,float);piv=np.asarray(piv);l=piv==-1;h=piv==1;sb=np.zeros(1)
    f=lambda a:np.ascontiguousarray(a).ctypes.data_as(P(ctypes.c_double)); A=[np.ascontiguousarray(v) for v in (x[l],y[l],x[h],y[h])]
    return lib.freetop(int(l.sum()),f(A[0]),f(A[1]),int(h.sum()),f(A[2]),f(A[3]),ctypes.c_double(tol),ctypes.c_double(gap),ctypes.c_double(math.log(.5)/yr),ctypes.c_double(math.log(2)/yr),f(sb)),sb[0]
def ziglog(y,k=math.log(1.1)):
    out=[];hi=lo=0;d=0
    for i,v in enumerate(y):
        if d>=0 and v>y[hi]:hi=i
        if d<=0 and v<y[lo]:lo=i
        if d>=0 and y[hi]-v>=k: out.append((hi,1));d=-1;lo=i
        elif d<=0 and v-y[lo]>=k: out.append((lo,-1));d=1;hi=i
    return out
def compare(x,y,f,brute=1):
    """f = tunnel.fit result; returns dict of flags"""
    x=np.asarray(x,float);y=np.asarray(y,float);pv=np.zeros(len(y),int)
    for i,d in ziglog(y): pv[i]=d
    r={}
    lo=np.flatnonzero(pv==-1);hi=np.flatnonzero(pv==1); ft=freetop(x,y,pv,yr=52.18)[0] if len(lo) and len(hi) else 0
    if f is None: return dict(both_none=1) if ft<3 else dict(author_none=1)
    r['ok']=1; r['less']=int(f['count']<ft); r['more']=int(f['count']>ft); r['diff']=ft-f['count']; r['count_ne_top']=int(f['count']!=f['top']); r['off_close']=int(not f['onclose'])
    if brute: n=solve(x,y,pv,yr=52.18)[0]; r['brute']=1; r['brute_more']=int(n>f['count']); r['brute_ne_when_onclose']=int(f['onclose'] and n!=f['count']); r['brute_eq_when_off']=int(not f['onclose'] and n==f['count'])
    s,L,U=f['sl'],f['L'],f['U']; q=y-s*x; lo=np.flatnonzero(pv==-1);hi=np.flatnonzero(pv==1)
    tl=lo[abs(q[lo]-L)<=.03+1e-9]; tu=hi[abs(q[hi]-U)<=.03+1e-9]
    r['touch_bad']=int(list(tl)!=list(f['tl']) or list(tu)!=list(f['tu'])); r['sum_bad']=int(len(f['tl'])+len(f['tu'])!=f['count'])
    a,b=(U,L) if f['up'] else (L,U); r['anchor_bad']=int((f['onclose'] and (max(abs(q[f['i']]-a),abs(q[f['j']]-a),abs(q[f['k']]-b))>1e-9 or abs(x[f['j']]-x[f['i']])<104)) or U-L<=.06)
    c=[p for p in lo if q[p]<L-.06]; m=max([int((abs(q[lo]-q[p])<=.03+1e-10).sum()) for p in c],default=0)
    r['low_bad']=int(m!=len(f['td']) or (m>0)!=(f['D'] is not None)); r['slope_bad']=int(not math.log(.5)/52.18<=s<=math.log(2)/52.18)
    r['near_dup']=len(set(f['tl'])&set(f['tu'])); r['one_touch_side']=int(min(len(tl),len(tu))==1); r['neg']=int(s<=0); r['nolow']=int(m==0)
    return r
