#!/usr/bin/env python3
"""表-2: 正しい表に誤りを 1 つ入れ、恒等式が 1 つでも新しく破れるかを数える。
デフレーターは source/ の訂正版、着工統計と施工パッケージは ../../observations/jp の行を使う。
usage: python3 mistakes.py [N]      N は種類ごとの回数(はじめの値は 2000)"""
import csv
import glob
import os
import random
import re
import sys
import numpy as np
import openpyxl
import deflator

B = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "observations", "jp")
N = int(sys.argv[1]) if len(sys.argv) > 1 else 2000
random.seed(20261230)
f=lambda t:np.array([[np.nan if v is None else float(v) for v in t[k]] for k in t])
q,m,names=deflator.T['2608-v2'][2],deflator.T['2608-v2'][1],deflator.NAMES; ks=[k for k in q if all((k[0],k[1]+j) in m for j in range(3))]
Qm=f({k:q[k] for k in ks}); Mm=np.array([np.mean([[float(v) for v in m[(k[0],k[1]+j)]] for j in range(3)],axis=0) for k in ks])
d=np.abs(Qm-Mm); w=np.argwhere(d>0.1+1e-9); print('quarter table',Qm.shape,'true table: cells over 0.1:',len(w),[(ks[i],names[j],float(Qm[i,j]),round(float(Mm[i,j]),4)) for i,j in w])
base=set(map(tuple,w))
def def_ok(T):
    bad={tuple(x) for x in np.argwhere(np.abs(T-Mm)>0.1+1e-9)}-base; return bad
def diag(T,bad,dr,dc):
    if not bad: return 0
    hit=0
    for i,j in bad:
        a,b=i-dr,j-dc
        if 0<=a<T.shape[0] and 0<=b<T.shape[1] and abs(T[i,j]-Mm[a,b])<=0.1+1e-9: hit+=1
    return hit/len(bad)
# building starts: 48 areas x (total and six structures) x three measures; two families of sums
rows={}; col={}
for x in csv.DictReader(open(B+'/cost_sqft_mlit_chakko_2026_09.csv',encoding='utf-8')):
    if x['source_id']!='estat-chakko-t6-1-2026-09' or x['price_basis']=='cost_per_m2': continue
    c,r=re.match(r'B00601!([A-Z]+)(\d+)',x['source_page']).groups()
    rows[(int(r),openpyxl.utils.column_index_from_string(c))]=int(x['price'] or 0)
R=sorted({r for r,_ in rows}); C=sorted({c for _,c in rows}); T6=np.array([[rows.get((r,c),0) for c in C] for r in R],dtype=np.int64); print('starts',T6.shape)
def t6_ok(T): 
    a=(T[0]!=T[1:].sum(0)).sum(); g=T.reshape(T.shape[0],-1,3); b=(g[:,0]!=g[:,1:].sum(1)).sum(); return int(a+b)
print('starts true table: sums that do not hold',t6_ok(T6))
# package prices: shares of machine, labour, material
P={}
for fn in sorted(glob.glob(B+'/work_mlit_sekou_package_ratio*')):
    for x in csv.DictReader(open(fn,encoding='utf-8')):
        k=x['note'].split('機労材構成比 ')[-1].split('(')[0].strip()
        if k in 'KRZS' and len(k)==1 and x['price']: P.setdefault(re.search(r'obs_id=([0-9a-f]+)',x['note']).group(1),[0,0,0,0])['KRZS'.index(k)]=round(float(x['price'])*100)
P=np.array(list(P.values()),dtype=np.int64); pk=lambda T:int((T.sum(1)!=10000).sum()); print('packages',P.shape,'true table: rows not 100',pk(P))
def block(T,lo_h=3):
    r,c=T.shape; h=random.randint(lo_h,r); wd=random.randint(2,max(2,min(c-1,33))) if c>4 else 2
    i=random.randint(0,r-h); j=random.randint(1,c-wd); return i,i+h,j,j+wd
def colshift(T): U=T.copy(); a,b,c,d=block(T); U[a:b,c:d]=T[a:b,c-1:d-1]; return U
def rowshift(T): 
    U=T.copy(); r,c=T.shape; wd=random.randint(1,c); j=random.randint(0,c-wd); h=random.randint(2,min(r-1,30)); i=random.randint(1,r-h); U[i:i+h,j:j+wd]=T[i-1:i+h-1,j:j+wd]; return U
def cell(T,g,scale):
    U=T.copy()
    while True:
        i,j=random.randrange(T.shape[0]),random.randrange(T.shape[1]); v=T[i,j]
        if np.isnan(v) or v==0: continue
        z=g(int(round(v*scale)))
        if z is None: continue
        U[i,j]=z/scale if scale!=1 else z; return U
def swap(n):
    s=str(n); p=[i for i in range(len(s)-1) if s[i]!=s[i+1] and not(i==0 and s[1]=='0')]
    if not p: return None
    i=random.choice(p); return int(s[:i]+s[i+1]+s[i]+s[i+2:])
def last(n): return n+random.choice((-1,1))
kinds=[('one column to the right, a block',lambda T,s:colshift(T)),('one row down, a block',lambda T,s:rowshift(T)),('two digits changed places, one cell',lambda T,s:cell(T,swap,s)),('ten times, one cell',lambda T,s:cell(T,lambda n:n*10,s)),('last digit one off, one cell',lambda T,s:cell(T,last,s))]
print('%-40s %9s %9s %9s'%('mistake','index','starts','package'))
for n,g in kinds:
    a=b=c=0; same=[0,0,0]; dg=[]
    for _ in range(N):
        U=g(Qm,10); 
        if np.array_equal(U,Qm): same[0]+=1
        else:
            bad=def_ok(U); a+=bool(bad)
            if 'column' in n and bad: dg.append(diag(U,bad,0,1))
            if 'row' in n and bad: dg.append(diag(U,bad,1,0))
        U=g(T6,1); 
        if np.array_equal(U,T6): same[1]+=1
        else: b+=t6_ok(U)>0
        U=g(P,1)
        if np.array_equal(U,P): same[2]+=1
        else: c+=pk(U)>0
    print('%-40s'%n,*['%d/%d'%(x,N-s) for x,s in zip((a,b,c),same)],'| cells that point to the true place: %.3f'%np.mean(dg) if dg else '')
