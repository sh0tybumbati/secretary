#!/usr/bin/env python3
"""Generates Hisho's icon: branding/hisho-icon.svg and hisho-icon-small.svg (for tiny sizes).

A techo (Japanese planner) in isometric line-art on the app's blue tile, kept to the essentials:
a plain white cover with square-ish corners, stacked page edges, a solid spine, a vermilion
binding band across the cover and a bookmark ribbon. Pure geometry - no fonts or dependencies.

    python3 branding/make-icon.py && branding/export.sh
"""
import math, pathlib
RED="#e23d2e"; WHITE="#ffffff"; BODY="#2d62df"; SPINE="#e6efff"
C=math.sqrt(3)/2

def build(small=False):
    U,V,T=430,480,(116 if small else 108)      # cover size along the two iso axes, and thickness
    ox,oy=118,468                               # screen position of the cover's left corner
    layers=4 if small else 7
    sw_page=(13 if small else 9); sw_cover=(24 if small else 18)
    r=18                                        # small corner radius: crisp, only slightly softened
    P=lambda u,v:(ox+C*(u+v), oy+0.5*(u-v))
    f=lambda pts,dy=0:" ".join(f"{x:.1f},{y+dy:.1f}" for x,y in pts)

    def slab(dy):
        pts=[]
        for cu,cv,a0 in [(r,r,180),(U-r,r,270),(U-r,V-r,0),(r,V-r,90)]:
            for i in range(5):
                a=math.radians(a0+90*i/4)
                pts.append(P(cu+r*math.cos(a), cv+r*math.sin(a)))
        return f'<polygon points="{f(pts,dy)}"'

    o=['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><title>Hisho 秘書</title>',
       '<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4d8ef7"/><stop offset="1" stop-color="#1d4ed8"/></linearGradient></defs>',
       '<rect width="1024" height="1024" rx="230" fill="url(#bg)"/>']

    # bookmark ribbon: hangs out of the page-edge face (drawn first so the book overlaps its top)
    rb=P(U*0.30,0); rw=(48 if small else 42); drop=(108 if small else 104)
    o.append(f'<path d="M{rb[0]-rw/2:.1f} {rb[1]+T*0.5:.1f} V{rb[1]+T+drop:.1f} L{rb[0]:.1f} {rb[1]+T+drop-36:.1f} L{rb[0]+rw/2:.1f} {rb[1]+T+drop:.1f} V{rb[1]+T*0.5:.1f} Z" fill="{RED}" stroke="{WHITE}" stroke-width="{sw_page}" stroke-linejoin="round"/>')

    # pages (white outlines on blue) and the cover on top
    for k in range(layers,-1,-1):
        t=T*k/layers; top=(k==0); bottom=(k==layers)
        o.append(f'{slab(t)} fill="{WHITE if top else BODY}" stroke="{WHITE}" stroke-width="{sw_cover if (top or bottom) else sw_page}" stroke-linejoin="round"/>')

    # spine: one solid cover edge along the front-right face
    a,b=P(U,r),P(U,V-r)
    o.append(f'<polygon points="{f([a,b,(b[0],b[1]+T),(a[0],a[1]+T)])}" fill="{SPINE}" stroke="{WHITE}" stroke-width="{sw_page}" stroke-linejoin="round"/>')

    # binding band: across the cover and down over the spine
    bw=(70 if small else 60)
    b0=V*0.5-bw/2; b1=b0+bw
    o.append(f'<polygon points="{f([P(0,b0),P(U,b0),P(U,b1),P(0,b1)])}" fill="{RED}"/>')
    s0,s1=P(U,b0),P(U,b1)
    o.append(f'<polygon points="{f([s0,s1,(s1[0],s1[1]+T),(s0[0],s0[1]+T)])}" fill="{RED}"/>')

    o.append('</svg>')
    return "\n".join(o)

here = pathlib.Path(__file__).parent
(here / "hisho-icon.svg").write_text(build(False), encoding="utf-8")
(here / "hisho-icon-small.svg").write_text(build(True), encoding="utf-8")
print("wrote hisho-icon.svg, hisho-icon-small.svg")
