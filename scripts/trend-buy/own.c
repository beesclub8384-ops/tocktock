// independent brute force: every pair of weekly closes on one line, every weekly close on the other
#include <stdlib.h>
#include <math.h>
#include <string.h>
static int cmp(const void*a,const void*b){double x=*(double*)a,y=*(double*)b;return x<y?-1:x>y;}
static int lb(double*a,int n,double v){int l=0,h=n;while(l<h){int m=(l+h)/2;if(a[m]<v)l=m+1;else h=m;}return l;}
static int cnt(double*a,int n,double o,double tol){return lb(a,n,nextafter(o+tol,1e9))-lb(a,n,o-tol);}
static int maxwin(double*a,int n,double w){int b=0,l=0;for(int r=0;r<n;r++){while(a[r]-a[l]>w)l++;if(r-l+1>b)b=r-l+1;}return b;}
// piv: 0 none, -1 low, 1 high
int own(int T,const double*x,const double*y,const int*piv,double tol,double gap,double smin,double smax,double minx,int pivonly,double*out){
 int*L=malloc(4*T),*H=malloc(4*T),nl=0,nh=0;for(int i=0;i<T;i++){if(piv[i]<0)L[nl++]=i;if(piv[i]>0)H[nh++]=i;}
 double*rl=malloc(8*T),*rh=malloc(8*T),*r=malloc(8*T);int best=-1;
 for(int i=0;i<T;i++){if(pivonly&&!piv[i])continue;for(int j=i+1;j<T;j++){ if(pivonly&&!piv[j])continue;
  if(x[j]-x[i]<minx)continue; double s=(y[j]-y[i])/(x[j]-x[i]); if(s<smin||s>smax)continue;
  double o=y[i]-s*x[i];
  for(int k=0;k<nl;k++)rl[k]=y[L[k]]-s*x[L[k]]; for(int k=0;k<nh;k++)rh[k]=y[H[k]]-s*x[H[k]];
  int cl=0,ch=0;for(int k=0;k<nl;k++)cl+=fabs(rl[k]-o)<=tol;for(int k=0;k<nh;k++)ch+=fabs(rh[k]-o)<=tol;
  qsort(rl,nl,8,cmp);qsort(rh,nh,8,cmp);
  int a=cl>0&&cl+maxwin(rh,nh,2*tol+1e-12)>best, b=ch>0&&ch+maxwin(rl,nl,2*tol+1e-12)>best;
  if(!a&&!b)continue;
  for(int t=0;t<T;t++){ if(pivonly&&!piv[t])continue; double q=y[t]-s*x[t];
   if(a&&q>o+gap){int c=cnt(rh,nh,q,tol);if(c&&cl+c>best){best=cl+c;out[0]=s;out[1]=o;out[2]=q;out[3]=cl;out[4]=c;out[5]=i;out[6]=j;out[7]=t;}}
   if(b&&q<o-gap){int c=cnt(rl,nl,q,tol);if(c&&ch+c>best){best=ch+c;out[0]=s;out[1]=q;out[2]=o;out[3]=c;out[4]=ch;out[5]=i;out[6]=j;out[7]=t;}}
  }}}
 free(L);free(H);free(rl);free(rh);free(r);return best;}
// free maximum (lines need not pass through closes): sets A (lows in a 2tol window), B (highs in a 2tol window), lines more than gap apart
static int cmpi(const void*a,const void*b){return cmp(a,b);}
int freetop(int nl,const double*xl,const double*yl,int nh,const double*xh,const double*yh,double tol,double gap,double smin,double smax,double*sb){
 int cap=2*(nl*nl+nh*nh)+4,m=0;double*S=malloc(8*cap);S[m++]=smin;S[m++]=smax;
 for(int g=0;g<2;g++){int n=g?nh:nl;const double*x=g?xh:xl,*y=g?yh:yl;for(int i=0;i<n;i++)for(int j=i+1;j<n;j++)for(int e=-1;e<2;e+=2){double s=(y[j]-y[i]+e*2*tol)/(x[j]-x[i]);if(s>smin&&s<smax)S[m++]=s;}}
 // slopes where a high and a low cross matter too for the separation; midpoints of the merged set handle all but thin cells
 qsort(S,m,8,cmpi);double*a=malloc(8*nl+8),*b=malloc(8*nh+8);int*pa=malloc(4*nl+4);int best=0;double W=2*tol+1e-11;
 for(int k=0;k<2*m-1;k++){double s=k&1?(S[k/2]+S[k/2+1])/2:S[k/2];
  for(int i=0;i<nl;i++)a[i]=yl[i]-s*xl[i];for(int i=0;i<nh;i++)b[i]=yh[i]-s*xh[i];qsort(a,nl,8,cmp);qsort(b,nh,8,cmp);
  // lower line L=a[r]-tol (as low as possible) for window ending at r; upper line U=b[q]+tol for window starting at q
  int l=0;for(int r=0;r<nl;r++){while(a[r]-a[l]>W)l++;pa[r]=r-l+1;if(r&&pa[r-1]>pa[r])pa[r]=pa[r-1];}
  int e=0,r=-1;for(int q=0;q<nh;q++){if(e<q)e=q;while(e<nh&&b[e]-b[q]<=W)e++;while(r+1<nl&&(b[q]+tol)-(a[r+1]-tol)>gap+1e-12)r++;if(r>=0&&pa[r]+e-q>best){best=pa[r]+e-q;*sb=s;}}}
 free(S);free(a);free(b);free(pa);return best;}
