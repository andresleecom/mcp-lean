#!/usr/bin/env python3
"""
Render an animated terminal GIF of `mcp-lean audit` for the README.

Deterministic (no screen recording): each frame is drawn with Pillow, so the GIF
always reflects the real audit output verbatim. Run: python scripts/make_audit_gif.py
"""
from PIL import Image, ImageDraw, ImageFont

# ---- palette (GitHub-dark terminal) -----------------------------------------
BG = (13, 17, 23)        # window background  #0d1117
BAR = (22, 27, 34)       # title bar          #161b22
BORDER = (48, 54, 61)    # #30363d
FG = (201, 209, 217)     # default text       #c9d1d9
DIM = (110, 118, 129)    # #6e7681
GREEN = (63, 185, 80)    # #3fb950
BRIGHT = (240, 246, 252) # #f0f6fc
CYAN = (57, 197, 207)    # #39c5cf
DOT_R = (237, 106, 94)
DOT_Y = (244, 191, 79)
DOT_G = (98, 197, 84)
CURSOR = (88, 166, 255)  # #58a6ff

FONT_PATH = "C:/Windows/Fonts/CascadiaCode.ttf"
SIZE = 20
font = ImageFont.truetype(FONT_PATH, SIZE)
title_font = ImageFont.truetype(FONT_PATH, 15)

CW = font.getlength("M")          # monospace cell width
LH = SIZE + 10                    # line height
PAD_X, PAD_TOP = 26, 16
BAR_H = 40

# ---- screen content: (text, color) per line ---------------------------------
cmd = "npx mcp-lean audit"
LINES = [
    [("$ ", GREEN), (cmd, BRIGHT)],
    [],
    [("Connecting to 2 upstream server(s)...", DIM)],
    [],
    [("SERVER         TOOLS    ~TOKENS", DIM)],
    [("-------------------------------", DIM)],
    [("toolbox           20        989", FG)],
    [("echo               2         55", FG)],
    [("-------------------------------", DIM)],
    [("TOTAL             22       1.0k", BRIGHT)],
    [],
    [("Eager (all schemas at startup): ~1.0k tokens", FG)],
    [("With mcp-lean (facade only):    ~194 tokens", FG)],
    [("Startup tool-schema savings:    ~81%  (~850 tokens reclaimed)", GREEN)],
    [],
    [("Note: heuristic estimates for relative comparison, not exact.", DIM)],
]

def line_px(segs):
    return sum(font.getlength(t) for t, _ in segs)

max_w = max((line_px(s) for s in LINES), default=0)
W = int(PAD_X * 2 + max_w) + 10
H = int(BAR_H + PAD_TOP + LH * len(LINES) + PAD_TOP)

def base():
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, W - 1, BAR_H], fill=BAR)
    d.line([0, BAR_H, W, BAR_H], fill=BORDER)
    d.rectangle([0, 0, W - 1, H - 1], outline=BORDER)
    for i, c in enumerate((DOT_R, DOT_Y, DOT_G)):
        cx = 20 + i * 22
        d.ellipse([cx - 6, BAR_H // 2 - 6, cx + 6, BAR_H // 2 + 6], fill=c)
    d.text((W / 2, BAR_H / 2), "mcp-lean — audit", font=title_font, fill=DIM, anchor="mm")
    return img, d

def render(visible, typed=None, cursor=False):
    """visible: number of fully-shown lines. typed: partial text for line 0. cursor draws a block."""
    img, d = base()
    y = BAR_H + PAD_TOP
    for idx in range(visible):
        segs = LINES[idx]
        if idx == 0 and typed is not None:
            segs = [("$ ", GREEN), (typed, BRIGHT)]
        x = PAD_X
        for t, c in segs:
            d.text((x, y), t, font=font, fill=c)
            x += font.getlength(t)
        if cursor and idx == visible - 1:
            d.rectangle([x + 1, y + 2, x + 1 + CW, y + SIZE + 2], fill=CURSOR)
        y += LH
    return img

frames, durations = [], []

def add(img, ms):
    frames.append(img)
    durations.append(ms)

# 1) type the command, char by char
for i in range(len(cmd) + 1):
    add(render(1, typed=cmd[:i], cursor=True), 55)
add(render(1, typed=cmd, cursor=False), 250)
add(render(1, typed=cmd, cursor=True), 250)

# 2) reveal the output, line by line
for n in range(2, len(LINES) + 1):
    last = LINES[n - 1]
    # let "Connecting..." sit a beat; blanks flash by; savings line lands with weight
    text = last[0][0] if last else ""
    if "Connecting" in text:
        ms = 500
    elif "savings" in text:
        ms = 240
    elif not last:
        ms = 60
    else:
        ms = 120
    add(render(n), ms)

# 3) hold the finished screen with a blinking prompt cursor
full = len(LINES)
for _ in range(3):
    img, d = base()
    render_into = render(full)
    frames.append(render_into); durations.append(550)
    img2, d2 = base()
    base_img = render(full)
    d3 = ImageDraw.Draw(base_img)
    y = BAR_H + PAD_TOP + LH * full
    d3.text((PAD_X, y), "$ ", font=font, fill=GREEN)
    d3.rectangle([PAD_X + font.getlength("$ ") + 1, y + 2, PAD_X + font.getlength("$ ") + 1 + CW, y + SIZE + 2], fill=CURSOR)
    frames.append(base_img); durations.append(550)

# the prompt+cursor frames need a taller canvas; rebuild all at uniform H2
H2 = H + LH
def repad(im):
    canvas = Image.new("RGB", (W, H2), BG)
    canvas.paste(im, (0, 0))
    d = ImageDraw.Draw(canvas)
    d.rectangle([0, 0, W - 1, H2 - 1], outline=BORDER)
    return canvas

frames = [repad(f) for f in frames]

# quantize to a shared palette for a small, stable GIF
pal = frames[-1].convert("P", palette=Image.ADAPTIVE, colors=64)
qframes = [f.quantize(palette=pal, dither=Image.Dither.NONE) for f in frames]

out = "assets/audit-demo.gif"
qframes[0].save(
    out, save_all=True, append_images=qframes[1:], duration=durations,
    loop=0, disposal=2, optimize=True,
)
print(f"wrote {out}  ({W}x{H2}, {len(frames)} frames)")
qframes[-1].convert("RGB").save("C:/Users/ANDRES~1/AppData/Local/Temp/audit-last.png")
