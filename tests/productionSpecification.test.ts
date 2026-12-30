import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyFilmStyle, FILM_STYLES } from '../lib/filmStyleIntent.ts';
import { resolveProductionSpecification as resolve, resolveModelProductionStyles, productionExportAspect, productionExportResolution, assertSupportedProductionSpecification } from '../lib/productionSpecification.ts';
import { actorDirectionForLine, isNarratorDirection, NARRATOR_DIRECTIONS, narratorDirectionForScene, narratorSceneGain } from '../lib/narratorDirection.ts';

test('only new wide clip projects change the saved orientation contract',async()=>{
  const {directorClipLayout}=await import('../lib/productionSpecification.ts');
  const {productionProjectIdentity}=await import('../src/zero/compiler/persistedSceneContract.ts');
  const spec=resolve('Anime in 16:9');
  const wide={...spec,clipLayout:'wide-v1' as const};
  assert.equal(directorClipLayout(undefined),undefined);
  assert.equal(directorClipLayout(spec),undefined);
  assert.equal(directorClipLayout(wide),'wide-v1');
  assert.throws(()=>directorClipLayout({...wide,aspectRatio:'9:16'}),/Bildformat/);
  const identity=(s:typeof spec)=>productionProjectIdentity({productionSpecification:s} as never);
  assert.notEqual(identity(spec),identity(wide));
  assert.equal(identity(spec),identity({...spec,clipLayout:undefined}));
});

test('one prompt controls runtime, format, language, style and quality', () => {
  const spec = resolve('Erstelle eine 90 Sekunden lange Anime-Serie in 16:9 und 1080p auf Deutsch');
  assert.deepEqual(spec, { version: 1, durationSec: 90, aspectRatio: '16:9', language: 'de', quality: 'high-end', qualityExplicit: true, requestedResolution: '1080p', styles: ['anime'], excludedStyles: [], styleSource: 'explicit' });
  assert.equal(productionExportAspect(spec), '16:9');
  assert.equal(productionExportResolution(spec), '1080p');
});
test('fallback duration and legacy export remain stable', () => {
  const spec = resolve('PROJECT ZERO – DIE NACHRICHT');
  assert.equal(spec.durationSec, 80);
  assert.equal(resolve('PROJECT ZERO – DIE NACHRICHT', 95).durationSec, 95);
  assert.equal(resolve('02:13 Uhr').durationSec, 80);
  assert.equal(productionExportAspect(undefined), '9:16');
  assert.equal(productionExportResolution(undefined), undefined);
  assert.equal(productionExportAspect({ version: 2, aspectRatio: '16:9' }), '9:16');
  assert.equal(productionExportResolution({ version: 2, requestedResolution: '720p' }), undefined);
});
test('minutes, decimal minutes and scene sound cues', () => {
  assert.equal(resolve('20 Minuten Film').durationSec, 1200);
  assert.equal(resolve('2,5 Minuten Film; bei 3 Sekunden Klopfen').durationSec, 150);
  assert.equal(resolve('80-Sekunden-Film; nach 5s Regen').durationSec, 80);
  assert.equal(resolve('Bei 3 Sekunden Klopfen', 90).durationSec, 90);
});
test('one continuous minutes-and-seconds phrase sets the full runtime', () => {
  assert.equal(resolve('Erstelle einen Film von 1 Minute und 20 Sekunden.').durationSec, 80);
  assert.equal(resolve('Create a 2 minute 15 second anime film.').durationSec, 135);
  assert.equal(resolve('Ein 1-Minute-20-Sekunden-Film.').durationSec, 80);
  assert.equal(resolve('19 Minuten 60 Sekunden Film.').durationSec, 1200);
  assert.throws(() => resolve('20 Minuten 1 Sekunde Film'), /1200/);
  assert.throws(() => resolve('2 Minuten oder 30 Sekunden Film'), /Mehrere unterschiedliche/);
});
test('compound timing cues and quoted alternate durations do not affect runtime', () => {
  assert.equal(resolve('90 Sekunden Film. Nach 1 Minute und 5 Sekunden klopft es.').durationSec, 90);
  assert.equal(resolve('90 Sekunden Film. „1 Minute 20 Sekunden bleiben uns.“').durationSec, 90);
  assert.equal(resolve('1 Minute 20 Sekunden pro Szene.', 95).durationSec, 95);
  assert.equal(resolve('1 Minute und 20 Sekunden Film. 80 Sekunden Gesamtdauer.').durationSec, 80);
});
test('sound, narration and named dialogue keep their own clocks and formats', () => {
  const prompt = [
    'Serie: Das Licht im Hafen', 'Staffel 2, Folge 1', 'Regen am Hafen.',
    'Ton: Regen bis 5 Sekunden.', 'Geräusch: ab 1,5 s Wind bis 9 s',
    'Erzähler: 10 Minuten vergehen.', 'Dialog [Mara]: 3 Sekunden! Laufzeit 01:30 und 4K auf Englisch.',
    'Dialog: Die Uhr zeigt 9:16. Wir haben 1m20s.',
  ].join('\n');
  const spec = resolve(prompt, 80);
  assert.equal(spec.durationSec, 80);
  assert.equal(spec.language, 'de');
  assert.equal(spec.requestedResolution, null);
  assert.equal(resolve(prompt+'; 90 Sekunden Film in 16:9').durationSec, 90);
  assert.equal(resolve(prompt+'; 90 Sekunden Film in 16:9').aspectRatio, '16:9');
  assert.equal(resolve('Dauer: 00:45\n  Ton: Regen bis 1m05s; Geräusch: until 3 seconds rain').durationSec,45);
  assert.throws(()=>resolve(prompt+'\n5 Sekunden Film'), /Filmlänge/);
  assert.throws(()=>resolve(prompt+'\n80 Sekunden Film oder 90 Sekunden Film'), /Filmlängen/);
  assert.throws(()=>assertSupportedProductionSpecification(resolve(prompt+'; Auflösung: 4K')),/4K/);
});
test('invalid or ambiguous duration, ratio and resolution are rejected', () => {
  for (const prompt of ['19 Sekunden', '1201 Sekunden', '80 Sekunden oder 90 Sekunden', '9:16 und 16:9', '1:1', '1080p oder 4K']) assert.throws(() => resolve(prompt));
  assert.throws(() => resolve('', Infinity));
  assert.throws(() => resolve('', 10));
  assert.equal(resolve('20 Sekunden').durationSec, 20);
});
test('resolution and quality intent are explicit and persisted', () => {
  assert.equal(resolve('Kinoqualität').qualityExplicit, true);
  assert.equal(resolve('Full HD').requestedResolution, '1080p');
  assert.equal(resolve('1080 × 1920').requestedResolution, '1080p');
  assert.equal(productionExportResolution(resolve('720p')), '720p');
  assert.equal(resolve('Film').qualityExplicit, false);
  assert.equal(resolve('Film').quality, 'high-end');
  const spec = resolve('4K');
  assert.equal(spec.requestedResolution, '2160p');
  assert.throws(() => assertSupportedProductionSpecification(spec), /4K/);
});
test('foreign languages are recognized but not silently produced in German', () => {
  for(const prompt of ['Anime auf Japanisch','Sprache: Japanisch','Anime in Japanese','Anime mit japanischen Stimmen','Anime with Japanese dialogue']){
    const film=resolve(prompt);
    assert.equal(film.language,'ja');
    assert.throws(()=>assertSupportedProductionSpecification(film),/nur Deutsch/);
  }
  for(const prompt of ['Japanese anime in 16:9','In Japanese anime style','Ein Film in japanischer Zeichentrickästhetik','Er sagt: „Auf Japanisch.“']){
    assert.equal(resolve(prompt).language,'de');
  }
  for (const [prompt, language] of [['auf Englisch', 'en'], ['auf Türkisch', 'tr'], ['in French', 'fr'], ['Sprache: Spanisch', 'es']]) {
    const spec = resolve(prompt);
    assert.equal(spec.language, language);
    assert.throws(() => assertSupportedProductionSpecification(spec), /nur Deutsch/);
  }
  assert.doesNotThrow(() => assertSupportedProductionSpecification(resolve('auf Deutsch')));
  assert.throws(() => resolve('auf Deutsch und auf Englisch'), /Mehrsprachige/);
});
test('semantic model selection accepts only known IDs and respects explicit style', () => {
  const empty = resolve('Ein Detektiv folgt einer Spur');
  assert.equal(empty.styleSource, 'unspecified');
  for (const style of FILM_STYLES) {
    const spec = resolveModelProductionStyles(empty, [style.id, style.id]);
    assert.deepEqual(spec.styles, [style.id]);
    assert.equal(spec.styleSource, 'model');
    const scene = applyFilmStyle({ imagePrompt: 'detective', videoPrompt: 'walks' }, { version: 1, styles: spec.styles, direction: style.direction });
    assert.ok(scene.videoPrompt.startsWith(style.direction));
  }
  for (const candidate of [null, 'anime', ['unknown'], ['anime', 1], [], Array(16).fill('anime')]) assert.equal(resolveModelProductionStyles(empty, candidate), empty);
  const explicit = resolve('Anime');
  assert.equal(resolveModelProductionStyles(explicit, ['cartoon']), explicit);
});
test('negative style instructions also constrain model inference', () => {
  const spec = resolve('Ohne fotorealistisches CGI');
  assert.deepEqual(spec.excludedStyles, ['photoreal-cgi']);
  assert.equal(resolveModelProductionStyles(spec, ['photoreal-cgi']), spec);
  assert.deepEqual(resolveModelProductionStyles(spec, ['anime']).styles, ['anime']);
  assert.deepEqual(resolve('Kein Anime, sondern Realfilm').styles, ['live-action']);
});
test('actor mood is directed without imposing narrator timbre or gain', () => {
  for (const [line, direction] of [['Hilfe!', 'actor-urgent'], ['Sei still.', 'actor-quiet'], ['Es tut mir leid.', 'actor-sad'], ['Wir haben es geschafft!', 'actor-joyful']]) {
    const selected = actorDirectionForLine({ title: 'Dialog' }, line);
    assert.equal(selected, direction);
    assert.ok(isNarratorDirection(selected));
    if (!selected) assert.fail('missing direction');
    assert.match(NARRATOR_DIRECTIONS[selected].style, /individuelle Rollenstimme/);
    assert.equal(NARRATOR_DIRECTIONS[selected].gain, 1);
  }
  assert.equal(actorDirectionForLine({ title: 'Dialog' }, 'Hallo.'), undefined);
  assert.equal(isNarratorDirection('actor-unknown'), false);
});
test('thriller narration gain remains isolated from character dialogue', () => {
  const scene = { title: 'Panik', soundCue: '', narrationText: 'Plötzlich wurde es still.' };
  assert.equal(narratorDirectionForScene('Thriller', scene), 'urgent');
  assert.equal(narratorSceneGain('Thriller', { ...scene, dialogueText: 'Hallo' }), 1);
  assert.equal(narratorSceneGain('Thriller', { ...scene, title: 'Flüstern', narrationText: 'Leise.' }), 0.76);
});

test('Japanese is an art direction, not a change of speech language or a fallback to cheap 3D',()=>{
  const spec=resolve('Hochwertige eigene japanische Animes auf Deutsch, keine billige 3D-Animation.');
  assert.deepEqual(spec.styles,['anime']);
  assert.deepEqual(spec.excludedStyles,['3d-cgi']);
  assert.equal(spec.qualityExplicit,true);
  assert.equal(spec.language,'de');
  const other=resolve('Die Figur sagt „Hochwertige Animes“. Kein japanischer Anime.');
  assert.equal(other.qualityExplicit,false);
  assert.deepEqual(other.styles,[]);
  assert.deepEqual(other.excludedStyles,['anime']);
  assert.deepEqual(resolveModelProductionStyles(other,['anime']),other);
});

test('episode numbering, story countdowns and shot limits do not change film runtime', () => {
  assert.equal(resolve('PROJECT ZERO – Staffel 1, Folge 1: DIE NACHRICHT. Erstelle einen 80 Sekunden langen Film. „Du hast noch 60 Sekunden.“').durationSec, 80);
  assert.equal(resolve('80 Sekunden Film. Elias hat noch 60 Sekunden. 10 Sekunden pro Szene.').durationSec, 80);
  assert.equal(resolve('Staffel 1 Szene 2. Die Tür öffnet sich in 30 Sekunden.', 95).durationSec, 95);
  assert.equal(resolve('80-Sekunden-Film; bei 3 Sekunden Klopfen; nach 5s Regen').durationSec, 80);
  assert.equal(resolve('20 Minuten Film. „Nur noch 5 Minuten!“').durationSec, 1200);
  assert.throws(() => resolve('80 Sekunden oder 90 Sekunden Film'), /Mehrere unterschiedliche/);
});

test('voice and facial direction follow emotion without changing lines or duration', async () => {
  const { actorDirectionForLine, actorMotionDirection, narratorDirectionForScene } = await import('../lib/narratorDirection.ts');
  const { enhanceMotionPrompt } = await import('../lib/clipQuality.ts');
  const scene = {title: 'Der Abschied', soundCue: 'Wind', narrationText: 'Sie nahm Abschied.'};
  assert.equal(narratorDirectionForScene('Drama', scene), 'narrator-sad');
  assert.equal(narratorDirectionForScene('Komödie', {...scene, title:'Wir haben es geschafft', narrationText:'Jubel'}), 'narrator-joyful');
  const line = 'Es tut mir leid.';
  const direction = actorMotionDirection(actorDirectionForLine(scene, line));
  const prompt = enhanceMotionPrompt('Two people say goodbye.', true, true, direction);
  assert.match(prompt, /brief lowered glance/);
  assert.ok(!prompt.includes(line));
  assert.equal(enhanceMotionPrompt('X'.repeat(1999), true, true, direction), 'X'.repeat(1999));
});

test('quoted creative content cannot override the requested output settings', () => {
  const spec = resolve('80 Sekunden in 9:16 und Full HD auf Deutsch. Elias sagt: „Der alte Anime lief in 16:9 und 4K auf Englisch.“');
  assert.equal(spec.aspectRatio, '9:16');
  assert.equal(spec.requestedResolution, '1080p');
  assert.equal(spec.language, 'de');
  assert.deepEqual(spec.styles, []);
  assert.deepEqual(resolve('„Kein Anime“, sagt Elias.').excludedStyles, []);
});

test('standard pixel dimensions set the format and quality together', () => {
  assert.equal(resolve('1920 × 1080').aspectRatio, '16:9');
  assert.equal(resolve('1080 × 1920').aspectRatio, '9:16');
  assert.equal(resolve('1280x720').requestedResolution, '720p');
  assert.equal(resolve('720x1280').aspectRatio, '9:16');
  assert.equal(resolve('3840 × 2160').requestedResolution, '2160p');
  assert.throws(() => assertSupportedProductionSpecification(resolve('2160 × 3840')), /4K/);
  assert.throws(() => resolve('9:16 und 1920 × 1080'), /Ausgabeformate/);
});

test('compact and labeled clock runtimes control the production timeline', () => {
  assert.equal(resolve('Anime, 1m20s, Hochformat.', 95).durationSec, 80);
  assert.equal(resolve('Anime, 2m 15s, Hochformat.').durationSec, 135);
  assert.equal(resolve('Dauer: 01:30, 16:9, Full HD.').durationSec, 90);
  assert.equal(resolve('Runtime 00:01:25 in landscape.').durationSec, 85);
  assert.equal(resolve('Filmlänge = 20:00.').durationSec, 1200);
  assert.throws(() => resolve('Laufzeit: 20:01'), /1200/);
  assert.throws(() => resolve('Dauer: 01:75'), /Zeitformat/);
  assert.throws(() => resolve('1m20s oder Laufzeit: 01:35'), /Mehrere unterschiedliche/);
});

test('technical clock notation stays distinct from framing and scene cues', () => {
  const film = resolve('Dauer: 09:16, Querformat.');
  assert.equal(film.durationSec, 556);
  assert.equal(film.aspectRatio, '16:9');
  assert.equal(resolve('Elias schaut um 01:20 auf die Uhr. Hochformat.', 95).durationSec, 95);
  assert.equal(resolve('Querformat. Elias schaut um 9:16 auf die Uhr.').aspectRatio, '16:9');
  assert.equal(resolve('Querformat. Es ist 9:16 Uhr.').aspectRatio, '16:9');
  assert.equal(resolve('90 Sekunden Film. Nach 1m05s klopft es. Dauer: 00:25 pro Szene.').durationSec, 90);
  assert.equal(resolve('„Laufzeit: 06:55“, steht auf dem Plakat. 80 Sekunden Film.').durationSec, 80);
});

test('uniform scene plans determine the total runtime rather than one shot duration', () => {
  for (const [prompt, duration] of [
    ['Erstelle 8 Szenen à 10 Sekunden im Hochformat.', 80],
    ['Create 12 shots of 5 seconds each in landscape.', 60],
    ['Film in 4 Szenen mit jeweils 7,5 Sekunden.', 30],
    ['120 Szenen zu je 10 Sekunden.', 1200],
    ['80 Sekunden Film. 8 Szenen à 10 Sekunden.', 80],
  ] as const) assert.equal(resolve(prompt).durationSec, duration, prompt);
});
test('uniform scene plans preserve the production limit and reject conflicting runtimes', () => {
  assert.throws(() => resolve('90 Sekunden Film. 8 Szenen à 10 Sekunden.'), /Mehrere unterschiedliche/);
  assert.throws(() => resolve('121 Szenen à 10 Sekunden.'), /1200/);
  for (const prompt of ['0 Szenen à 10 Sekunden.', '8 Szenen à 0 Sekunden.']) assert.throws(() => resolve(prompt), /Szenenplan/);
});
test('partial scene timing and quoted scene plans do not redefine the full runtime', () => {
  assert.equal(resolve('80 Sekunden Film, davon 2 Szenen à 5 Sekunden.').durationSec, 80);
  assert.equal(resolve('90 Sekunden Film. Szenen à 10 Sekunden.').durationSec, 90);
  assert.equal(resolve('90 Sekunden Film. 5 Sekunden je Einstellung.').durationSec, 90);
  assert.equal(resolve('80 Sekunden Film. „8 Szenen à 5 Sekunden“, sagt Mara.').durationSec, 80);
});
test('explicit unsupported pixel resolutions are not silently replaced by the default', () => {
  for (const prompt of ['Auflösung: 1080x1080', 'Ausgabeauflösung: 2560 × 1440', 'output resolution 1024x1024']) {
    assert.throws(() => resolve(prompt), /Auflösung/i);
  }
  assert.equal(resolve('Auflösung: 1080x1920').requestedResolution, '1080p');
  assert.equal(resolve('„Auflösung: 1080x1080“, steht auf dem Plakat.').requestedResolution, null);
});
test('sparse model style proposals are rejected rather than introducing an undefined style', () => {
  const spec = resolve('Elias wartet.');
  assert.equal(resolveModelProductionStyles(spec, Array(1)), spec);
  assert.equal(resolveModelProductionStyles(spec, ['anime', , 'cartoon']), spec);
});

test('explicit format exclusions do not trigger ambiguity or select the excluded default', () => {
  const spec = resolve('80 Sekunden, Querformat statt Hochformat, 720p statt 1080p.');
  assert.equal(spec.aspectRatio, '16:9');
  assert.equal(spec.requestedResolution, '720p');
  assert.equal(resolve('Kein Hochformat und kein 1080p').aspectRatio, '16:9');
  assert.equal(resolve('Kein Hochformat und kein 1080p').requestedResolution, '720p');
  assert.throws(() => resolve('Hochformat, aber kein Hochformat'), /Ausgabeformate/);
});
