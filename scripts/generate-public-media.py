"""Offline frontend derivatives. Requires fonttools[woff] and imageio-ffmpeg."""
import json
from pathlib import Path
import subprocess

import imageio_ffmpeg
from fontTools.ttLib import TTFont

root = Path(__file__).resolve().parents[1]
output = root / 'src/assets/optimized'
output.mkdir(exist_ok=True)
fonts = root / 'src/assets/Fonts/Poppins'
for name in ['Regular', 'ExtraLight', 'Light', 'Medium']:
    font = TTFont(fonts / f'Poppins-{name}.ttf')
    font.flavor = 'woff2'
    font.save(fonts / f'Poppins-{name}.woff2')

metrics = []
ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
for name, original in [('about', 'Corporativa Acatenango.mp4'), ('ethos', '2A8A6990.mp4')]:
    source = root / 'src/assets/Videos' / original
    video = output / f'{name}-video.mp4'
    poster = output / f'{name}-poster.jpg'
    args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', str(source),
            '-map', '0:v:0', '-vf', 'scale=min(1280\\,iw):-2', '-c:v', 'libx264',
            '-preset', 'medium', '-crf', '26', '-threads', '2', '-pix_fmt', 'yuv420p', '-an',
            '-movflags', '+faststart', str(video)]
    subprocess.run([ffmpeg, *args], check=True)
    subprocess.run([ffmpeg, '-hide_banner', '-loglevel', 'error', '-y', '-ss', '1',
                    '-i', str(video), '-frames:v', '1', '-q:v', '3', str(poster)], check=True)
    def metadata(file):
        reader = imageio_ffmpeg.read_frames(str(file))
        try:
            info = next(reader)
            return {key: info[key] for key in ['size', 'fps', 'duration']}
        finally:
            reader.close()
    metrics.append({'name': name, 'originalBytes': source.stat().st_size,
                    'optimizedBytes': video.stat().st_size,
                    'original': metadata(source), 'optimized': metadata(video)})
    print(json.dumps(metrics[-1]), flush=True)
(root / 'tmp/public-video-metrics.json').write_text(json.dumps(metrics, indent=2), encoding='utf8')
