# -*- coding: utf-8 -*-
"""한국 기준가 변경(분할·병합·감자·권리락·인적분할·평가가격) 판정. 두 가지 방법이 있다.
judge(): 2020년 이후. 거래소 공식 자료의 상장주식수로 가린다(사무실 PC 정리본의 규칙을 그대로 옮김).
2단계: 기준가 변경 판정. 규칙(적용 전에 확정):
용어 r=기준가/전일종가, s=상장주식수 배율(그 간격 안 또는 뒤 90거래일), 정지=앞뒤 거래일 사이 거래 없는 날 수. 구간 [0.49,2.05]=재개 때 거래소가 호가 50~200%에서 정하는 평가가격의 범위.
N0 앞이나 뒤에 거래일이 없음 -> 가격에 영향 없음
M  시장이 바뀜(코넥스->코스닥 등) -> 새 시장 기준가. 조정 안 함(실제 값)
T  |r-1|<=0.4% 이고 r>1, 주식수 변화 없음, 정지<=3 -> 호가단위 맞춤. 조정 안 함
R  정지<=3 이고 r<1 -> (재개일에 주식수가 정확한 비로 바뀌었으면 S1) 권리락(무상·유상증자·주식배당). r 로 조정. 뒤 90일 주식수 증가가 있으면 근거 '강'
SPIN 인적분할: 재개일에 새로 상장된 종목의 주식수 b 와 s+b 가 1(액면분할이 함께면 5·10)에 0.3% 안, 또는 신설회사만 액면분할이면 s+b/5(10)=1(0.05%), 또는 이름 앞 두 글자가 같고 s<0.97. 단 r x s=1 인 정수비 병합·분할은 제외 -> 조정 안 함, 이전 구간 D (참고 배율만 계산)
S1 r x s 가 1의 2% 안(단계 하나 또는 1.2배 넘는 단계들의 곱) -> 분할·병합·감자. 분모 5 이하의 정확한 비가 있으면 그 비, 없으면 0.5% 안에서 맞을 때만 r(아니면 U; r 자체가 정확한 비면 그 비)
S2 s 가 정수배(0.5%)이거나 1/정수, r x s 가 [0.49,2.05] 안 -> 병합·감자·분할. 재개 기준가가 이론가와 다르므로 정확한 주식수 비로 조정
S3 (S2 보다 먼저: r 이 정수비이고 Yahoo 분할과 같으면 r) r 이 정수비(0.5%)이고 [0.49,2.05] 밖이며 주식수도 같은 방향 -> r 로 조정; 또는 Yahoo 분할비가 r 또는 s 와 10% 안이고 정수비 -> Yahoo 비
V  남은 것 중 설명 안 된 주식수 감소(<0.97)도 정수배 증가도 없고 r 이 [0.49,2.05] 안 -> 거래재개 평가가격. 조정 안 함(실제 가치 변화)
   단 정지<30 이고 r<0.998 이며 뒤 90일 안에 증자(s>=1/r x0.98)가 있으면 권리락일 수도 있어 U
U  그 밖 -> 가릴 수 없음. 조정 안 함, 이전 구간 D
"""
import itertools
from fractions import Fraction
import numpy as np, pandas as pd

def gaps(o, SP):
    """o: 공식 일봉 전체(코드·날짜 순). 거래일 -> 다음 거래일 간격마다 기준가 변경을 모은다"""
    o = o.sort_values(["code", "date"], kind="stable", ignore_index=True)
    first=o.groupby('code').first().reset_index()[['code','date','name','market','shares','base','close']]
    cal=sorted(o.date.unique())
    out=[]; hm=0
    for code,g in o.groupby('code',sort=False):
        d=g.date.to_numpy(); c=g.close.to_numpy(float); b=g.base.to_numpy(float); s=g.shares.to_numpy(float); t=g.traded.to_numpy(); m=g.market.to_numpy(); nm=g.name.to_numpy()
        n=len(g)
        if n<2: continue
        r=np.ones(n); r[1:]=b[1:]/c[:-1]; mv=np.where(t==0,c/b,1.0)
        ev=np.where(np.abs(r-1)>1e-12)[0]; hv=np.where((t==0)&(np.abs(mv-1)>1e-12))[0]
        tr=np.where(t==1)[0]
        keys={}
        for i in list(ev):
            k=np.searchsorted(tr,i,side='left'); j=tr[k] if k<len(tr) else -1; p=tr[k-1] if k>0 else -1
            keys.setdefault((p,j),[]).append(i)
        for i in hv:
            k=np.searchsorted(tr,i,side='left'); j=tr[k] if k<len(tr) else -1; p=tr[k-1] if k>0 else -1
            keys.setdefault((p,j),[])
        for (p,j),E in keys.items():
            a=max(p,0); z=j if j>=0 else n-1
            R=float(np.prod([r[i] for i in E])) if E else 1.0
            H=float(np.prod(mv[a+1:z])) if z>a+1 else 1.0
            lo=max(a-10,0); hi=min(z+90,n-1)
            st=[(int(q-z),float(s[q]/s[q-1])) for q in range(lo+1,hi+1) if s[q]!=s[q-1]]
            big=[x for x in st if abs(x[1]-1)>.003]
            out.append(dict(code=code,name=nm[z],p=int(p),j=int(j),pdate=d[p] if p>=0 else '',jdate=d[j] if j>=0 else '',evdates=[d[i] for i in E],evprev=[c[i-1] for i in E],evbase=[b[i] for i in E],R=R,H=H,
                halt=int(z-a-1) if p>=0 else int(z),prev=c[a],base=b[z],S0=float(s[z]/s[a]),sa=s[a],sz=s[z],steps=big,m0=m[a],m1=m[z],close=c[z],n=n,
                ysp=[x for x in SP.get(code,[]) if d[a]<x[0] <=d[min(z+10,n-1)] or d[max(a-5,0)]<=x[0]<=d[z]]))
    return pd.DataFrame(out), first, cal

def judge(G, F, cal):
    pos={d:i for i,d in enumerate(cal)}
    newby={d:g for d,g in F[F.date>'2020-01-02'].groupby('date')}
    def integ(x,t=.005):
        y=x if x>=1 else 1/x; k=round(y); return (float(k) if x>=1 else 1.0/k) if k>=2 and abs(y/k-1)<=t else None
    def simple(x):
        f=Fraction(x).limit_denominator(5) if x>=1 else 1/Fraction(1/x).limit_denominator(5); return float(f) if abs(x/float(f)-1)<=.001 and abs(float(f)-1)>.02 else None
    fc={}
    for c,sh,cl in zip(F.code,F.shares,F.close): fc[c]=(sh,cl)
    spin={}
    E=G[(G.p>=0)&(G.j>=0)]
    def spintest(g):
        """재개일 신규상장(스팩 제외) 종목 중 s+b 가 1(액면분할이 함께면 5·10)에 0.3% 안, 또는 신설회사만 액면분할이면 s+b/5(10)=1(0.05%)이거나, 이름 앞 두 글자가 같고 주식수가 줄어든 경우"""
        N=newby.get(g.jdate)
        if N is None or g.halt<4: return None
        cand=[g.S0]+[s for q,s in g.steps if -3<=q<=10 and s<.97]+[v for y,v in g.ysp if v<.97]
        r=g.R
        for s0 in cand:
            if abs(s0-1)<.01 or (abs(r*s0-1)<=.02 and simple(s0)): continue
            hold=[x for x in N.itertuples() if '스팩' not in x.name and x.name[:2]==g.name[:2] and s0<.97]
            for x in N.itertuples():
                if '스팩' in x.name: continue
                t=s0+x.shares/g.sa; k=round(t)
                if s0<.97 and any(abs(s0+x.shares/g.sa/m-1)<=.0005 for m in (5,10)): return x.code,x.name,x.shares/g.sa,np.nan,1,s0
                if (k==1 or (k in (5,10) and s0>1.1)) and x.shares/g.sa>.02 and abs(t/k-1)<=.003: return x.code,x.name,x.shares/g.sa,x.close,k,s0
            if hold: return hold[0].code,'+'.join(x.name for x in hold),sum(x.shares for x in hold)/g.sa,np.nan,1,s0
        return None
    for g in E[E.halt>=4].itertuples():
        q=spintest(g)
        if q: spin[(g.code,g.jdate)]=q
    sp5={(c[:5],d):v for (c,d),v in spin.items()}
    rows=[]; 
    for g in G.itertuples():
        ing=[(q,s) for q,s in g.steps if -g.halt-1<=q<=10]
        if len(g.evdates)==0:
            red=[s for q,s in g.steps if -g.halt<=q<=0 and s<.9] if g.p>=0 and g.j>=0 else []
            if red and g.halt>=4: rows.append((g.code,g.name,g.jdate,g.pdate,g.jdate,g.prev,g.base,g.R,g.halt,g.m0,g.m1,'U',1.0,f'기준가 그대로인데 주식수 {np.prod(red):.4f}배',1.0)); 
            continue
        base=lambda d,p,b,v,f,w,sf=np.nan: rows.append((g.code,g.name,d,g.pdate,g.jdate,p,b,b/p,g.halt,g.m0,g.m1,v,f,w,sf))
        evs=list(zip(g.evdates,g.evprev,g.evbase))
        if g.p<0 or g.j<0:
            for e in evs: base(*e,'N0',1.0,'앞 또는 뒤 거래일 없음')
            continue
        if g.m0!=g.m1:
            for e in evs: base(*e,'M',1.0,f'{g.m0}->{g.m1}, 주식수 {g.S0:.4f}배')
            continue
        sp=spin.get((g.code,g.jdate)) or (sp5.get((g.code[:5],g.jdate)) if g.halt>=4 else None)
        if sp:
            own=sp[5]; sf=np.nan
            if (g.code,g.jdate) in spin: sf=g.close/(own*g.close+sp[2]*sp[3])
            for e in evs: base(*e,'SPIN',1.0,f'인적분할: 같은 날 {sp[0]} {sp[1]} 신규상장, 주식수 {g.S0:.4f}배',sf)
            continue
        used=set(); left=[]
        for d,p,b in evs:
            r=b/p; off=pos[d]-pos[g.jdate]
            if g.halt<=3:
                up=[s for q,s in g.steps if q>=0 and s>1]; ev=np.prod(up) if up else 1
                st=[s for q,s in g.steps if -g.halt<=q<=1 and simple(1/s) and abs(r*s-1)<=.02]
                if st and abs(r-1)>.02: base(d,p,b,'S1',simple(1/st[0]),f'주식수 {st[0]:.4f}배(재개일)'); continue
                if r<.996 or (r<1 and up): base(d,p,b,'R',r,('주식수 증가 뒤따름 강 %.4f배'%ev) if ev>=1/r*.98 else ('주식수 증가 일부 %.4f배'%ev if ev>1.003 else '주식수 증가 자료 없음(약)'))
                elif abs(r-1)<=.004: base(d,p,b,'T',1.0,'호가단위 맞춤')
                else: left.append((d,p,b))
                continue
            hit=None
            if abs(r-1)>.02:
                c=[(abs(q-off),(k,)) for k,(q,s) in enumerate(g.steps) if k not in used and abs(r*s-1)<=.02 and q-off<=90]
                if not c:
                    B=[k for k,(q,s) in enumerate(g.steps) if k not in used and (s>1.2 or s<.8) and abs(q-off)<=90]
                    for m in (2,3):
                        for z in itertools.combinations(B,m):
                            if abs(r*np.prod([g.steps[k][1] for k in z])-1)<=.02 and not .49<=r<=2.05: c.append((m,z))
                if c:
                    z=min(c)[1]; used|=set(z); s=float(np.prod([g.steps[k][1] for k in z])); f=simple(1/s) or simple(r); hit=('S1',f if f and abs(f/r-1)<=.025 else r,f'주식수 {s:.4f}배') if (f or abs(r*s-1)<=.005) else ('U',1.0,f'주식수 {s:.4f}배와 비슷하나 정수비도 정확한 일치도 아님')
            if hit is None and not used and integ(r,.003) and not .49<=r<=2.05 and any(abs(v*r-1)<.01 for y,v in g.ysp):
                hit=('S3',integ(r,.003),f'기준가가 정확한 정수비이고 Yahoo 분할 같음, 주식수 {g.S0:.4f}배'); used|={k for k,(q,s) in enumerate(g.steps) if -g.halt-1<=q<=10}
            if hit is None:
                for k,(q,s) in enumerate(g.steps):
                    if k in used or not(-g.halt-1<=q<=10): continue
                    i=integ(s)
                    if i and .49<=r*s<=2.05 and abs(q-off)<=60: used.add(k); hit=('S2',1/i,f'주식수 {s:.4f}배, 재개 기준가는 이론가의 {r*s:.3f}배'); break
            if hit is None:
                i=integ(r); tot=g.S0; same=(tot<.9 and r>1) or (tot>1.1 and r<1)
                Y=[v for y,v in g.ysp if integ(v,.002)]
                if i and not .49<=r<=2.05 and same and not used:
                    hit=('S3',i,f'기준가가 정확한 정수비, 주식수 {tot:.4f}배'+(', Yahoo 분할 같음' if any(abs(v*r-1)<.01 for v in Y) else ''))
                    used|={k for k,(q,s) in enumerate(g.steps) if -g.halt-1<=q<=10}
                else:
                    for v in Y:
                        if len(g.ysp)==1 and not used and abs(tot/v-1)<=.1 and .49<=r*v<=2.05: hit=('S3',1/v,f'Yahoo 분할 {v:g}, 주식수 {tot:.4f}배'); used|={k for k,(q,s) in enumerate(g.steps) if -g.halt-1<=q<=10}; break
            if hit: base(d,p,b,*hit)
            else: left.append((d,p,b))
        for d,p,b in left:
            r=b/p
            U=[s for k,(q,s) in enumerate(g.steps) if k not in used and -g.halt-1<=q<=10 and s<.97]
            I=[s for k,(q,s) in enumerate(g.steps) if k not in used and -g.halt-1<=q<=10 and s>1.9 and integ(s,.002)]
            lt=[s for k,(q,s) in enumerate(g.steps) if k not in used and q>0 and s>=1/r*.98 and s>1.02]
            yy=[v for y,v in g.ysp if v<.985]
            if U: base(d,p,b,'U',1.0,'설명 안 되는 주식수 감소 '+','.join('%.4f'%x for x in U))
            elif I: base(d,p,b,'U',1.0,'정수배 주식 증가 '+','.join('%.3f'%x for x in I))
            elif not .49<=r<=2.05: base(d,p,b,'U',1.0,'평가가격 범위 밖, 주식수 근거 없음')
            elif g.halt<30 and yy: base(d,p,b,'U',1.0,'공식 주식수는 그대로인데 Yahoo 분할 '+','.join('%.3f'%x for x in yy))
            elif g.halt<30 and r<.998 and lt: base(d,p,b,'U',1.0,'권리락인지 평가가격인지 불명, 뒤 주식수 '+','.join('%.3f'%x for x in lt))
            else: base(d,p,b,'V',1.0,f'정지 {g.halt}일 뒤 재개, 분할·감자 근거 없음')
    return pd.DataFrame(rows,columns='code name date prev_traded resume prev_close base ratio halt_days market0 market1 verdict factor evidence spinoff_ref_factor'.split())
