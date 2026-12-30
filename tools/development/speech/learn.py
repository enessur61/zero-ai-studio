"""Train the local speech rig on synthetic isolated German phones only.
Optional reproduction tool. Uses NumPy and scikit-learn, without network I/O.
Run vowels.mjs first. Pass that folder and a new output file as arguments.
"""
import json, sys, wave
from pathlib import Path
import numpy as np
from sklearn.neural_network import MLPClassifier
from sklearn.metrics import confusion_matrix, balanced_accuracy_score

folder, target = map(Path, sys.argv[1:])
rng = np.random.default_rng(152707)
edges = np.array([2,5,8,11,14,17,20,23,26,29,32,36,40,44,48,53,58,63,69,75,82,90,99,109,120,132,145,159,175,192,210,229,249])
window = np.hanning(400)
def features(frames):
    spectrum = np.abs(np.fft.rfft(frames*window,n=512,axis=1))**2
    bands = np.stack([spectrum[:,a:b].mean(axis=1) for a,b in zip(edges,edges[1:])], axis=-1)
    return np.maximum(-1, np.log10(np.maximum(1e-10,bands/bands.max(axis=1,keepdims=True))) / 6)

def read(record):
    with wave.open(str(folder/record['file']), 'rb') as f:
        assert f.getframerate()==22050 and f.getsampwidth()==2 and f.getnchannels()==1
        data=np.frombuffer(f.readframes(f.getnframes()),dtype='<i2')/32768
    # Label only active, interior frames. No silence class can open a mouth.
    c=np.arange(370, len(data)-370, 175)
    pos=c[:,None]+(np.arange(400)-199.5)*(22050/16000)
    frames=np.interp(pos, np.arange(len(data)), data)
    rms=np.mean(frames**2,axis=1)**.5
    quarter=np.mean(frames.reshape(-1,4,100)**2,axis=2)**.5
    frames=frames[(rms>rms.max()*.12)&(quarter.min(axis=1)>rms.max()*.038)]
    assert len(frames)>=3,record['file']
    if not record['test']:
        # Match the range of gains and mild spectral colour of decoder resampling.
        sample=frames[rng.integers(len(frames),size=64)]
        gain=rng.uniform(-.26,.32,size=(64,1))
        sample=(1-gain)*sample+gain*np.roll(sample,1,axis=1)
        sample+=rng.normal(size=sample.shape)*rng.uniform(0,.01,size=(64,1))*np.std(sample,axis=1,keepdims=True)
        frames=sample
    return features(frames), np.full(len(frames),record['group']-1)

index=json.loads((folder/'index.json').read_text())
assert len(index)==480
datasets=[]
for test in (False,True):
    x,y=zip(*(read(record) for record in index if record['test']==test))
    datasets.append((np.vstack(x),np.concatenate(y)))
(x,y),(vx,vy)=datasets
assert len(set(d['voice'] for d in index if d['test']))==2
assert not set(d['voice'] for d in index if d['test']).intersection(d['voice'] for d in index if not d['test'])
model=MLPClassifier(hidden_layer_sizes=(32,16),activation='relu',max_iter=120,random_state=456,
                    learning_rate_init=.003,batch_size=128,early_stopping=True,n_iter_no_change=14,
                    validation_fraction=.09,tol=.00005)
model.fit(x,y)
params=[]
for weights,bias in zip(model.coefs_,model.intercepts_):
    params.append(np.round(np.concatenate([weights,bias[None]],axis=0).T,5).tolist())
def quantized(x):
    for layer in params:
        w=np.asarray(layer)
        logits=x@w[:,:-1].T+w[:,-1]
        x=np.maximum(logits,0)
    return logits.argmax(axis=1)
pred=quantized(vx)
print('train',x.shape,'validation',vx.shape,'iterations',model.n_iter_)
print('validation correct',int((pred==vy).sum()),'accuracy',float((pred==vy).mean()),'balanced',balanced_accuracy_score(vy,pred))
print(confusion_matrix(vy,pred))
result = ('// Local speech-to-mouth controller. Reproduction and scope in docs/development/zero-speech-rig.md.\n'
          +'export const edges = '+json.dumps(edges.tolist(),separators=(',',':'))+';\n'
          +'export const layers = [\n'+''.join('  [\n'+''.join('    '+json.dumps(r,separators=(',',':'))+',\n' for r in p)+'  ],\n' for p in params)+'];\n')
with target.open('x') as out:
    out.write(result)
