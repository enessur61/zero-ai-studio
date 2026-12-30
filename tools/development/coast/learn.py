"""Offline training for the original ZERO coastal light field.
Only analytic samples. No images, project records or model downloads.
Usage: learn.py new-weights.ts new-evaluation.f32
"""
from pathlib import Path
import json
import sys
import numpy as np
from sklearn.neural_network import MLPRegressor

weights, reference = map(Path, sys.argv[1:])
assert not weights.exists() and not reference.exists()
rng = np.random.default_rng(152613)

# Rows are daylight, early sun, dusk and moonlight. sRGB art direction.
# For the reference field the optical calculation is performed in linear light.
def paint(values, mode):
    return (np.asarray(values, dtype=np.float64)[mode] / 255.) ** 2.2


def rays(n):
    mode = rng.integers(0, 4, size=n)
    altitude = rng.uniform(0, .84, n)
    solar = np.array([.173,.06,.113,.173])[mode]
    azimuth = rng.uniform(-.98,.98,n)
    # Include near-horizon light transport, cloud cores and glancing rays.
    low = rng.random(n)<.38
    altitude[low]*=.32
    azimuth[rng.random(n)<.40]*=.23
    spread = 1/(1+29*azimuth**2+41*(altitude-solar)**2)
    haze = np.exp(-5.4*altitude)
    column, detail, slope = np.clip(rng.normal(0,.40,size=(3,n)),-1,1)
    view = np.minimum(1, np.abs(azimuth))
    inputs = np.column_stack((altitude/.42-1, view*2-1, spread*2-1, haze*2-1,
                              column,detail,slope,np.cos(49*altitude),np.eye(4)[mode]))
    zenith = paint([[23,83,151],[42,81,138],[34,40,103],[6,14,39]],mode)
    air = paint([[100,182,214],[201,132,147],[182,81,117],[27,55,96]],mode)
    horizon = paint([[240,234,203],[255,220,131],[255,156,78],[73,144,157]],mode)
    sun = paint([[255,247,217],[255,211,129],[255,151,82],[153,209,255]],mode)
    back = paint([[64,93,141],[82,81,126],[64,39,89],[10,25,53]],mode)
    sea = paint([[15,74,97],[22,46,87],[34,34,73],[6,17,43]],mode)
    # Altitude-dependent atmospheric extinction and broad forward scattering.
    t = haze[:,None]
    sky = (1-t)**2*zenith + 2*t*(1-t)*air + t**2*horizon
    sky += sun*(spread**2.25*(.19+.23*(mode%3!=0)))[:,None]
    # A ridged bank of drifting cumulus, accumulated from near to far.
    # Density, depth profile and illumination change across every column.
    total = np.zeros_like(sky)
    transmission = np.ones(n)
    density = np.maximum(0,column+.30*detail-.014+.052*np.cos(49*altitude))
    density *= 1-np.exp(-21*altitude)
    for k in range(24):
        d = (k+.5)/24
        lobe = np.maximum(0,1-(2*d-1+detail*.32)**2)
        extinction = density*(.55+1.15*lobe)*(.9+.28*np.sin(10*d+4*detail))
        opacity = 1-np.exp(-extinction*(7.5/24))
        occlusion = np.maximum(0,density*(1.55-d)-.57*slope+.08*np.sin(5*d+1.4*detail))
        direct = np.exp(-5*occlusion)
        rim = direct*(.49+.60*spread+.15*slope)*(.73+.34*lobe)
        ambient = back*(.72+.48*d) + sky*.18
        radiance = ambient + sun*rim[:,None]
        total += radiance*(transmission*opacity)[:,None]
        transmission *= 1-opacity
    cloudy = total + sky*transmission[:,None]
    # Grazing reflection. Wave normals are sampled in the renderer.
    fresnel = .035+.61*(1-altitude*.97)**5
    reflection = sea*(1-fresnel[:,None]) + cloudy*fresnel[:,None]
    reflection += sun*((.12+.32*transmission)*np.exp(-22*view-4*altitude))[:,None]
    values=np.clip(np.column_stack((cloudy,reflection)),0,1)**(1/2.2)
    return inputs.astype(np.float32), values.astype(np.float32)


x, y = rays(65536)
test, expected = rays(16384)
model = MLPRegressor(hidden_layer_sizes=(24,18), activation='relu', batch_size=512,
                     max_iter=350, learning_rate_init=.003, random_state=199,
                     tol=2e-8, n_iter_no_change=28, alpha=.000003)
for epoch in range(300):
    order=rng.permutation(len(x))
    model.partial_fit(x[order],y[order])
predicted = np.clip(model.predict(test), 0, 1)
errors = abs(expected-predicted)*255
print(json.dumps(dict(samples=len(x), test=len(test), epochs=epoch+1,
                      mean=float(errors.mean()), p95=float(np.percentile(errors,95)),
                      psnr=float(-10*np.log10(((predicted-expected)**2).mean())))))
layers = [np.column_stack((a.T,b)) for a,b in zip(model.coefs_,model.intercepts_)]
with weights.open('x') as out:
    out.write('// Original CPU coastal lighting network. Rebuild with tools/development/coast/learn.py.\n')
    out.write('export const layers:number[][][]=[\n')
    for layer in layers:
        out.write('  [\n')
        for row in layer:
            out.write('    ['+','.join(f'{v:.7g}' for v in row)+'],\n')
        out.write('  ],\n')
    out.write('];\n')
with reference.open('xb') as f:
    np.column_stack((test,expected)).astype('<f4').tofile(f)
