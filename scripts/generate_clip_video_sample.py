"""Draw an original animated CLIP-vocabulary vehicle and encode a supported MP4.

Requires Pillow, NumPy and FFmpeg. No downloaded pictures or model changes.
"""
import argparse
import json
import math
import os
from pathlib import Path
import random
import secrets
import shutil
import subprocess

import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
WIDTH, HEIGHT, FPS, SECONDS = 1280, 720, 30, 10


def background():
    top, bottom = np.array([104, 185, 230]), np.array([213, 236, 231])
    blend = np.linspace(0, 1, HEIGHT)[:, None, None]
    pixels = np.broadcast_to(top * (1 - blend) + bottom * blend, (HEIGHT, WIDTH, 3)).astype(np.uint8).copy()
    image = Image.fromarray(pixels)
    d = ImageDraw.Draw(image)
    d.ellipse((1030, 45, 1140, 155), fill='#ffe49a')
    d.polygon([(0, 375), (195, 140), (430, 390), (735, 155), (1035, 390), (1190, 225), (1280, 350), (1280, 500), (0, 500)], fill='#8fb8bc')
    d.polygon([(143, 203), (195, 140), (259, 208), (218, 193), (191, 208), (174, 190)], fill='#edf3ed')
    d.polygon([(680, 220), (735, 155), (806, 224), (756, 204), (733, 219), (715, 204)], fill='#edf3ed')
    d.ellipse((-220, 315, 780, 680), fill='#8bb878')
    d.ellipse((420, 345, 1620, 680), fill='#72a675')
    d.rectangle((0, 435, WIDTH, HEIGHT), fill='#8cba68')
    d.rectangle((0, 509, WIDTH, 527), fill='#c7d29e')
    d.rectangle((0, 527, WIDTH, 656), fill='#4a5663')
    d.rectangle((0, 532, WIDTH, 536), fill='#e9e5c9')
    d.rectangle((0, 643, WIDTH, 648), fill='#e9e5c9')
    return image


def cloud(d, x, y, s):
    for dx, dy, r in [(0, 12, 26), (31, 0, 36), (66, 13, 28)]:
        d.ellipse((x + (dx-r)*s, y + (dy-r)*s, x + (dx+r)*s, y + (dy+r)*s), fill='#f4faf5')


def tree(d, x, y, s):
    d.rectangle((x-8*s, y-90*s, x+8*s, y), fill='#655e46')
    d.ellipse((x-58*s, y-175*s, x+58*s, y-68*s), fill='#326d58')
    d.ellipse((x-46*s, y-191*s, x+35*s, y-100*s), fill='#418366')
    d.ellipse((x-27*s, y-186*s, x+27*s, y-142*s), fill='#579574')


def frame(base, topic, colour, t, phase):
    image = base.copy()
    d = ImageDraw.Draw(image)
    for x, y, scale in [(140, 100, 1.0), (560, 80, .8), (920, 160, .65)]:
        cloud(d, (x - 10*t) % (WIDTH+250) - 80, y, scale)
    for i in range(8):
        x = (i*235 - 55*t + 100) % (WIDTH+250) - 125
        tree(d, x, 493, .70 + .08*(i % 3))
    for i in range(13):
        x = (i*165 - 190*t) % (WIDTH+165) - 165
        d.rounded_rectangle((x, 592, x+93, 600), radius=3, fill='#f8e3a5')
    # The subject remains visible at all five midpoint sampling times.
    ox = 355 + 48*math.sin(2*math.pi*t/10 + phase)
    oy = 530 + 2*math.sin(2*math.pi*t*1.2)
    outline = '#273846'

    def box(rect, fill, radius=8, line=outline, width=4):
        a, b, c, e = rect
        d.rounded_rectangle((ox+a, oy+b, ox+c, oy+e), radius=radius, fill=fill, outline=line, width=width)

    def polygon(points, fill, line=outline, width=4):
        pts = [(ox+x, oy+y) for x,y in points]
        d.polygon(pts, fill=fill)
        if line:
            d.line(pts + [pts[0]], fill=line, width=width, joint='curve')

    length = {'car': 540, 'truck': 590, 'bus': 560}[topic]
    d.ellipse((ox-10, oy+29, ox+length+25, oy+69), fill='#35414b')
    wheels = [105, length-100]
    if topic == 'car':
        polygon([(15,-43),(60,-83),(135,-99),(205,-177),(365,-177),(446,-98),(505,-79),(535,-37),(525,22),(10,22)], colour, width=6)
        polygon([(164,-102),(222,-163),(278,-163),(278,-102)], '#a8dce8')
        polygon([(295,-163),(353,-163),(412,-102),(295,-102)], '#a8dce8')
        polygon([(225,-155),(250,-155),(189,-111),(174,-111)], '#d9f0ed', line=None)
        box((285,-87,420,8), colour, radius=6, width=2)
        box((360,-75,391,-68), '#263c4c', radius=3, width=0)
        box((475,-58,523,-36), '#fff1b1', radius=6, width=3)
        box((10,-39,34,-15), '#a93439', radius=3, width=2)
        box((15,6,525,23), '#d5dcdd', radius=7, width=3)
    elif topic == 'truck':
        box((5,-239,373,8), '#e5e9e4', radius=12, width=6)
        box((20,-220,358,-185), colour, radius=4, width=0)
        for x in range(45, 355, 49):
            d.line((ox+x,oy-173,ox+x,oy-9), fill='#c0cbd0', width=3)
        polygon([(389,-177),(503,-177),(566,-111),(585,-91),(585,20),(384,20)], colour, width=6)
        polygon([(407,-160),(493,-160),(539,-105),(407,-105)], '#a8dce8')
        box((412,-83,441,-76), '#263c4c', radius=3, width=0)
        box((547,-66,581,-37), '#fff1b1', radius=4, width=3)
        box((0,5,592,24), '#d1dcdf', radius=7, width=4)
        wheels = [92, 279, 489]
    else:
        box((0,-222,560,22), colour, radius=27, width=6)
        box((13,-211,549,-195), '#ffe6a0', radius=7, width=0)
        for x in [24,104,184,264,344]:
            box((x,-181,x+65,-95), '#a8dce8', radius=6, width=5)
            d.line((ox+x+8,oy-171,ox+x+44,oy-171), fill='#d9f0ed', width=5)
        box((439,-183,535,-40), '#344854', radius=9, width=4)
        box((449,-174,525,-100), '#a8dce8', radius=5, width=0)
        box((450,-89,483,-45), '#a8dce8', radius=3, width=0)
        box((492,-89,525,-45), '#a8dce8', radius=3, width=0)
        box((15,-74,425,-62), '#33414b', radius=1, width=0)
        box((15,-51,425,-42), '#33414b', radius=1, width=0)
        box((12,5,551,23), '#d5dcdd', radius=6, width=3)
        box((534,-28,554,-7), '#fff1b1', radius=3, width=2)

    for wx in wheels:
        cx, cy, r = ox+wx, oy+23, 45
        d.ellipse((cx-r,cy-r,cx+r,cy+r), fill='#25303b', outline='#182b34', width=5)
        d.ellipse((cx-29,cy-29,cx+29,cy+29), fill='#b6c8cc', outline='#718b98', width=4)
        for spoke in range(5):
            a = -t*8 + spoke*2*math.pi/5
            d.line((cx,cy,cx+24*math.cos(a),cy+24*math.sin(a)), fill='#5b7384', width=5)
        d.ellipse((cx-8,cy-8,cx+8,cy+8), fill='#e2e9df', outline='#5b7384', width=2)
    return image


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--ffmpeg', default=os.environ.get('FFMPEG_PATH') or shutil.which('ffmpeg'))
    parser.add_argument('--seed', type=int, help='Omit for a new random sample; reuse to reproduce it.')
    parser.add_argument('--output-dir', type=Path, default=ROOT/'ai-service'/'test-images'/'videos')
    args = parser.parse_args()
    if not args.ffmpeg:
        parser.error('Pass --ffmpeg with the FFmpeg executable path.')
    seed = args.seed if args.seed is not None else secrets.randbits(32)
    rng = random.Random(seed)
    vocabulary = json.loads((ROOT/'backend'/'data'/'clip-vocabulary.json').read_text(encoding='utf-8'))
    concepts = {e['name']: e for e in vocabulary['entries'] if 'image' in e['assetTypes']}
    topic = rng.choice([name for name in ('car','truck','bus') if name in concepts])
    colour = rng.choice(['#cf584b','#4585ad','#9a6ab1']) if topic != 'bus' else '#ecb94e'
    phase = rng.uniform(0, 2*math.pi)
    args.output_dir.mkdir(parents=True, exist_ok=True)
    stem = f'clip-{topic}-10s-{seed}'
    video, poster = args.output_dir/(stem+'.mp4'), args.output_dir/(stem+'.png')
    if video.exists() or poster.exists():
        parser.error('This output already exists; choose a different seed or output directory.')
    log = args.output_dir/(stem+'.ffmpeg.log')
    base = background()
    print(json.dumps({'seed':seed,'topic':topic,'output':str(video)}), flush=True)
    command = [args.ffmpeg, '-v','error','-nostdin','-f','rawvideo','-pix_fmt','rgb24',
               '-s',f'{WIDTH}x{HEIGHT}','-r',str(FPS),'-i','pipe:0','-an','-c:v','libx264',
               '-profile:v','high','-level:v','3.1','-pix_fmt','yuv420p','-crf','19',
               '-preset','medium','-threads','2','-movflags','+faststart',str(video)]
    with log.open('wb') as errors:
        process = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=errors)
        try:
            for i in range(FPS*SECONDS):
                image = frame(base,topic,colour,i/FPS,phase)
                if i == FPS*5:
                    image.save(poster)
                process.stdin.write(image.tobytes())
            process.stdin.close()
            if process.wait(timeout=60) != 0:
                raise RuntimeError(f'FFmpeg failed; see {log}')
        finally:
            if process.poll() is None:
                process.kill()
                process.wait()
    log.unlink()
    manifest = {'seed':seed,'subject':topic,'vocabularyConcept':concepts[topic]['id'],
                'vocabularyVersion':vocabulary['version'],'model':vocabulary['model'],
                'visibleVocabularyContent':[topic,'tree','grass','mountain','cartoon'],
                'durationSeconds':SECONDS,'width':WIDTH,'height':HEIGHT,'fps':FPS,
                'videoCodec':'H.264','audio':'none','sizeBytes':video.stat().st_size,
                'source':'Original programmatic Pillow drawing, encoded with FFmpeg; no third-party footage.',
                'purpose':'Functional upload/tag-review sample, not a tagging-accuracy benchmark.',
                'note':'Visible content is not a guarantee that CLIP will select every matching tag.'}
    (args.output_dir/(stem+'.json')).write_text(json.dumps(manifest,indent=2)+'\n',encoding='utf-8')
    print(json.dumps(manifest), flush=True)


if __name__ == '__main__':
    main()
