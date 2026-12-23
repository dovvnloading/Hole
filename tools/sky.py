"""Build milkyway.webp and stars.bin from public astronomical data.

Diffuse light: NASA/Goddard Space Flight Center Scientific Visualization
Studio, Deep Star Maps 2020 (Gaia DR2: ESA/Gaia/DPAC), galactic coordinates.
Point stars: Hipparcos and Tycho-2 through the ESA Gaia archive.
"""
import csv, io, math, struct, sys, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
import numpy as np
import OpenEXR
from PIL import Image

NASA = 'https://svs.gsfc.nasa.gov/vis/a000000/a004800/a004851/'
TAP = 'https://gea.esac.esa.int/tap-server/tap/sync'


def fetch(url, data=None):
    for attempt in range(3):
        try:
            with urllib.request.urlopen(url, data, timeout=120) as r:
                return r.read()
        except OSError as e:
            if attempt == 2:
                raise
            print('retry', url, e)


def exr(name):
    open(name, 'wb').write(fetch(NASA + name))
    ch = OpenEXR.File(name).channels()
    if 'RGB' in ch:
        v = ch['RGB'].pixels
    elif 'RGBA' in ch:
        v = ch['RGBA'].pixels[..., :3]
    else:
        v = np.stack([ch[c].pixels for c in 'RGB'], -1)
    return np.nan_to_num(v.astype(np.float64)).clip(0)


def query(sql):
    body = urllib.parse.urlencode(dict(REQUEST='doQuery', LANG='ADQL', FORMAT='csv', QUERY=sql)).encode()
    return list(csv.DictReader(io.StringIO(fetch(TAP, body).decode())))


# The archive returns at most 50,000 rows per query, so slice by right ascension.
LIMIT, SLICES = 50000, 12
sources = [
    ('SELECT ra,de AS dec,vmag AS v,b_v AS bv FROM public.hipparcos WHERE vmag IS NOT NULL', 'ra'),
    # Tycho-2 stars absent from Hipparcos, with the standard Johnson transform
    ('SELECT ra_deg AS ra,de_deg AS dec,vt_mag-0.09*(bt_mag-vt_mag) AS v,0.85*(bt_mag-vt_mag) AS bv '
     'FROM public.tycho2 WHERE vt_mag<9.6 AND hip IS NULL AND bt_mag IS NOT NULL', 'ra_deg'),
]
jobs = [f'{sql} AND {col}>={i*360/SLICES} AND {col}<{(i+1)*360/SLICES}' for sql, col in sources for i in range(SLICES)]
with ThreadPoolExecutor(8) as pool:
    maps = [pool.submit(exr, n) for n in ('milkyway_2020_4k_gal.exr', 'hiptyc_2020_4k_gal.exr')]
    tables = [pool.submit(query, q) for q in jobs]
    slices = [t.result() for t in tables]
    milky, points = (m.result() for m in maps)
assert all(0 < len(t) < LIMIT for t in slices), 'The archive truncated a slice'
rows = [r for t in slices for r in t]
print('catalogue rows', [len(t) for t in slices], 'maps', milky.shape, points.shape)
assert len(rows) > 180000, 'The archive truncated the catalogue'

ra = np.radians([float(r['ra']) for r in rows])
dec = np.radians([float(r['dec']) for r in rows])
mag = np.array([float(r['v']) for r in rows])
bv = np.array([float(r['bv'] or .6) for r in rows]).clip(-.4, 2.2)
# J2000 equatorial to galactic rotation (Hipparcos catalogue, volume 1)
G = np.array([[-.0548755604, -.8734370902, -.4838350155],
              [.4941094279, -.4448296300, .7469822445],
              [-.8676661490, -.1980763734, .4559837762]])
d = G @ np.stack([np.cos(dec)*np.cos(ra), np.cos(dec)*np.sin(ra), np.sin(dec)])

# The map puts the galactic centre in the middle with longitude to the left.
# Verify the handedness against the Magellanic Clouds and Andromeda.
H, W = milky.shape[:2]
weights = np.cos((np.arange(H) + .5)/H*np.pi - np.pi/2)[:, None]
pixel = 2*np.pi/W * np.pi/H * weights
lum = milky @ [.2126, .7152, .0722]


def patch(l, b, flip):
    x = int((.5 - flip*l/360) % 1*W)
    y = int((.5 - b/180)*H)
    return lum[y-20:y+20, np.arange(x-20, x+20) % W].mean()


for name, l, b in (('LMC', 280.47, -32.89), ('SMC', 302.8, -44.3), ('M31', 121.17, -21.57)):
    print(name, 'left', patch(l, b, 1), 'right', patch(l, b, -1))
assert patch(280.47, -32.89, 1) > 2*patch(280.47, -32.89, -1), 'Unexpected longitude direction'

# Put both sources on one photometric scale. The point-source map shares its
# units with the diffuse map, so its total light calibrates against the catalogue.
total = ((points @ [.2126, .7152, .0722])*pixel).sum()
flux = (10**(-.4*mag)).sum()
unit = total/flux
print('map units x sr per zero-magnitude star', unit, 'catalogue flux', flux)
scale = np.percentile(milky.max(-1), 99.95)
print('white level (zero-magnitude stars / sr)', scale/unit,
      'mean', (lum*pixel).sum()/(4*np.pi)/unit, 'white in map units', scale)
image = (np.sqrt((milky/scale).clip(0, 1))*255 + .5).astype(np.uint8)
Image.fromarray(image).save('milkyway.webp', quality=86, method=6)

# Octahedral position (16+16 bits), V magnitude and color temperature.
n = d/np.abs(d).sum(0)
fold = n[2] < 0
x = np.where(fold, (1-np.abs(n[1]))*np.where(n[0] < 0, -1, 1), n[0])
y = np.where(fold, (1-np.abs(n[0]))*np.where(n[1] < 0, -1, 1), n[1])
kelvin = 4600*(1/(.92*bv+1.7) + 1/(.92*bv+.62))
packed = np.zeros(len(mag), dtype='<u2,<u2,u1,u1')
packed['f0'] = np.clip((x*.5+.5)*65536, 0, 65535)
packed['f1'] = np.clip((y*.5+.5)*65536, 0, 65535)
packed['f2'] = np.clip(np.rint((mag+1.5)/15.5*255), 0, 255)
packed['f3'] = np.clip(np.rint(np.log(kelvin/2000)/np.log(20)*255), 0, 255)
packed[np.argsort(mag)].tofile('stars.bin')
print('stars', len(mag), 'brightest', mag.min(), 'faintest', mag.max(), 'median K', np.median(kelvin))
