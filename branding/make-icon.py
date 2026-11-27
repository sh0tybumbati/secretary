#!/usr/bin/env python3
"""Generates Hisho's icon: branding/hisho-icon.svg and hisho-icon-small.svg (for tiny sizes).

A techo (Japanese planner) in isometric line-art on the app's blue tile: stacked page edges,
a solid spine, a vermilion elastic band and bookmark ribbon, a week grid with one red "today"
square, a date header and a red seal. Pure geometry - no fonts or dependencies.

    python3 branding/make-icon.py && branding/export.sh
"""
import math, pathlib
RED="#e23d2e"; NAVY="#1d4ed8"; WHITE="#ffffff"; BODY="#2d62df"; SPINE="#e6efff"; GRID="#a9c2f1"
C=math.sqrt(3)/2
def build(small=False):
    s=1.15
    U,V,T=450,506,(120 if small else 112)
    ox,oy=98,494
    layers=4 if small else 7
    sw_page=(12 if small else 8); sw_cover=(22 if small else 16)
    r=60
    P=lambda u,v:(ox+C*(u+v), oy+0.5*(u-v))
    f=lambda pts,dy=0:" ".join(f"{x:.1f},{y+dy:.1f}" for x,y in pts)
    def rr(dy):
        pts=[]
        for cu,cv,a0 in [(r,r,180),(U-r,r,270),(U-r,V-r,0),(r,V-r,90)]:
            for i in range(9):
                a=math.radians(a0+90*i/8)
                pts.append(P(cu+r*math.cos(a), cv+r*math.sin(a)))
        return f'<polygon points="{f(pts,dy)}"'
    o=['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><title>Hisho 秘書</title>',
       '<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4d8ef7"/><stop offset="1" stop-color="#1d4ed8"/></linearGradient></defs>',
       '<rect width="1024" height="1024" rx="230" fill="url(#bg)"/>']
    # ribbon bookmark hanging from the page-edge face (drawn first so the book overlaps its top)
    rb=P(U*0.30,0); rw=(46 if small else 40)
    o.append(f'<path d="M{rb[0]-rw/2:.1f} {rb[1]+T*0.5:.1f} V{rb[1]+T+(105 if small else 100):.1f} L{rb[0]:.1f} {rb[1]+T+(70 if small else 66):.1f} L{rb[0]+rw/2:.1f} {rb[1]+T+(105 if small else 100):.1f} V{rb[1]+T*0.5:.1f} Z" fill="{RED}" stroke="{WHITE}" stroke-width="{sw_page}" stroke-linejoin="round"/>')
    # stacked pages: white outlines on blue
    for k in range(layers,-1,-1):
        t=T*k/layers; top=(k==0); bottom=(k==layers)
        fill=WHITE if top else BODY
        sw=sw_cover if (top or bottom) else sw_page
        o.append(f'{rr(t)} fill="{fill}" stroke="{WHITE}" stroke-width="{sw}" stroke-linejoin="round"/>')
    # spine: solid cover edge on the front-right face, with two hinge grooves
    a,b=P(U,r*0.9),P(U,V-r*0.9)
    o.append(f'<polygon points="{f([a,b,(b[0],b[1]+T),(a[0],a[1]+T)])}" fill="{SPINE}" stroke="{WHITE}" stroke-width="{sw_page}" stroke-linejoin="round"/>')
    if not small:
        for fr in (0.18,0.82):
            p=P(U,r*0.9+(V-r*1.8)*fr)
            o.append(f'<path d="M{p[0]:.1f} {p[1]+T*0.12:.1f} V{p[1]+T*0.88:.1f}" stroke="{GRID}" stroke-width="6" stroke-linecap="round"/>')
    # elastic band over the top and down the spine
    b0=V*0.50; b1=b0+(52 if small else 44)*s
    o.append(f'<polygon points="{f([P(0,b0),P(U,b0),P(U,b1),P(0,b1)])}" fill="{RED}"/>')
    sd=[P(U,b0),P(U,b1)]
    o.append(f'<polygon points="{f([sd[0],sd[1],(sd[1][0],sd[1][1]+T),(sd[0][0],sd[0][1]+T)])}" fill="{RED}"/>')
    # grid page
    cols,rows=(3,3) if small else (5,4)
    u0,u1=62*s*0.8,U-62*s*0.8; v0,v1=36*s,b0-30*s
    gx,gy=10*s,9*s; cw=(u1-u0-(cols-1)*gx)/cols; ch=(v1-v0-(rows-1)*gy)/rows
    for i in range(rows):
        for j in range(cols):
            x=u0+j*(cw+gx); y=v0+i*(ch+gy)
            q=[P(x,y),P(x+cw,y),P(x+cw,y+ch),P(x,y+ch)]
            today=(i,j)==(1,cols-2)
            o.append(f'<polygon points="{f(q)}" fill="{RED if today else "none"}" stroke="{RED if today else GRID}" stroke-width="{10 if small else 7}" stroke-linejoin="round"/>')
    # date header + seal beyond the band
    hv=b1+(V-b1)*0.50
    def seg(u1_,u2_,w): 
        A,B=P(u1_*s*0.8,hv),P(u2_*s*0.8,hv)
        return f'<path d="M{A[0]:.1f} {A[1]:.1f} L{B[0]:.1f} {B[1]:.1f}" stroke="{NAVY}" stroke-width="{w}" stroke-linecap="round"/>'
    o.append(seg(56,150,22 if small else 17))
    if not small: o.append(seg(175,205,17))
    cu,cv,cr=U-95*s*0.8,hv,(34 if small else 27)*s
    ring=lambda k:[P(cu+cr*k*math.cos(a),cv+cr*k*math.sin(a)) for a in [2*math.pi*i/32 for i in range(32)]]
    o.append(f'<polygon points="{f(ring(1))}" fill="{RED}"/>')
    o.append(f'<polygon points="{f(ring(.55))}" fill="none" stroke="#fff" stroke-width="6" opacity=".75"/>')
    o.append('</svg>')
    return "\n".join(o)
here = pathlib.Path(__file__).parent
(here / "hisho-icon.svg").write_text(build(False), encoding="utf-8")
(here / "hisho-icon-small.svg").write_text(build(True), encoding="utf-8")
print("wrote hisho-icon.svg, hisho-icon-small.svg")
