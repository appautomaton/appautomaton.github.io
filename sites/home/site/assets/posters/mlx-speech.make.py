"""Measure the four voices of the conversation on the MLX Speech page for the poster.

    uv run --no-project --with numpy --with scipy python mlx-speech.make.py talk.wav mlx-speech.json

talk.wav is that recording at 24 kHz in mono. The turns below were found by ear and by
timbre. Long silences are shortened, so the talk runs for about 29 seconds.
"""
import json,sys,numpy as np
from scipy.io import wavfile
from scipy.ndimage import gaussian_filter1d as blur,median_filter
from scipy.signal import find_peaks
sr,x=wavfile.read(sys.argv[1]);x=x/32768.
turns=[(0,1.02,3.43),(1,4.22,9.93),(2,12.6,15.73),(3,18.93,22.48),(0,24.09,26.35),(1,27.69,32.45),(2,33.76,37.36),(3,38.56,42.93)]
R=100;hop=sr//R;n=len(x)//hop
rms=np.array([np.sqrt(np.mean(x[max(0,i*hop-240):i*hop+480]**2)) for i in range(n)])
def f0(i):
    s=x[max(0,i*hop-480):i*hop+720]
    if len(s)<1200: return 0
    s=s*np.hanning(len(s));r=np.correlate(s,s,'full')[len(s)-1:]
    if r[0]<1e-3: return 0
    lo,hi=int(sr/330),int(sr/70);k=lo+np.argmax(r[lo:hi]);return sr/k if r[k]/r[0]>.5 else 0
F=np.array([f0(i) for i in range(n)]);db=20*np.log10(rms+1e-6)
tape=[[] for _ in range(4)];line=[]
for v,a,b in turns:
    q=np.arange(int(a*R),int(b*R));quiet=db[q]<-38;keep=np.ones(len(q),bool);i=0
    while i<len(q):
        j=i
        while j<len(q) and quiet[j]: j+=1
        if j-i>6: keep[i+3:j-3]=False
        i=max(j,i+1)
    q=q[keep];s=len(tape[v]);tape[v]+=list(q);line.append([v,s/R,len(tape[v])/R])
out=[]
for v in range(4):
    q=np.array(tape[v]);l=blur(rms[q]**.7,2.2,mode='wrap');l/=np.percentile(l,99)
    p=np.log2(np.maximum(F[q],1));ok=F[q]>0;m=np.median(p[ok]);ok&=abs(p-m)<.75;p=np.interp(np.arange(len(q)),np.flatnonzero(ok),p[ok]);p=blur(median_filter(p,9,mode='wrap'),7,mode='wrap')
    lo,hi=np.percentile(p,[2,98]);p=np.clip((p-lo)/(hi-lo),0,1)
    k,_=find_peaks(np.r_[l,l,l],prominence=.07,distance=9);k=k[(k>=len(l))&(k<2*len(l))]-len(l)
    cut=[]
    for a,b in zip(k,np.r_[k[1:],k[0]+len(l)]): w=np.arange(a,b)%len(l);cut.append(a+int(np.argmin(l[w])))
    cut=np.array(cut);syl=[]
    for i,c in enumerate(k):
        a=cut[i-1] if i else cut[-1]-len(l);b=cut[i];a=max(a,c-22);b=min(b,c+24);w=np.arange(a,b)%len(l);syl.append([int(a),int(b),int(c),int(round(99*min(1,l[c]))),int(round(99*p[w].mean()))])
    print(v,'seconds',len(q)/R,'syllables',len(k),'loud',[s[3] for s in syl],'dur',[s[1]-s[0] for s in syl])
    soft=blur(l,5,mode='wrap')
    out.append(dict(length=len(q),syllables=syl,loud=[int(round(99*min(1,a))) for a in soft[::2]],pitch=[int(round(99*a)) for a in p[::2]]))
json.dump(dict(voices=out,turns=[[v,round(a*R),round(b*R)] for v,a,b in line]),open(sys.argv[2],'w'),separators=(',',':'))
print(line)
