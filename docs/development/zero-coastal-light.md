# Küstenlicht im lokalen 3D-Storyboard

## Bedienung

Eine neue lokale 3D-Szene kann mit „Am Hafen ziehen Wolken auf.“ oder „Am Strand ziehen Morgenwolken auf.“ das Küstenlicht wählen. Die Regie setzt die Markierung `Himmel: Küstenlicht.` nur bei einer passenden Ortsangabe mit Wolken. Der Renderer verlangt zusätzlich einen passenden Außenort und einen verfügbaren Zeichenpuffer. Eine Szene mit vorhandenem Bild oder Video bleibt bei ihren Medien. Eine einzelne Figur braucht weiterhin eine unterstützte Aktion. Bei zwei Figuren gelten die Regeln für das Ensemble.

## Umfang

Ein kleines neuronales Netz berechnet im Browser aus der Blickrichtung, Wolkendichte, Tagesphase und Sonnenposition die RGB-Werte für Himmel und reflektierendes Wasser. Die Szenenuhr bewegt die Wetterproben und die Wellennormalen. Die Kamera ändert die Strahlen im Raum. Bei identischer Szenenzeit und Kameraposition ist der Bildhintergrund wiederholbar. Ein kleiner Puffer pro Zeichenfläche misst beim Hochformat 9 zu 16 höchstens 144 mal 256 Pixel.

Diese Funktion deckt die Beleuchtung einer Küstenkulisse ab. Figuren, Gesten, Sonnenkreis, Steg, Boote und Vordergrund entstehen prozedural. Frei aus beliebigen Drehbüchern erzeugte neuronale Videoclips und eine Abnahme aller Produktionsarten bleiben offen.

## Herkunft und Messung

Für das Training erzeugt das mitgelieferte Skript analytische Lichtproben mit 24 Tiefenstufen. Es integriert Absorption, atmosphärische Streuung und eine winkelabhängige Wasserreflexion in vier Lichtstimmungen. Die Berechnung verwendet ausschließlich eigene Formeln, Farbpaletten und feste Zufallsstartwerte. Trainingsumfang 65.536 Strahlen mit jeweils zwölf Eingängen, zwei ReLU-Schichten mit 24 und 18 Einheiten sowie sechs Farbausgängen. Der Export enthält die 10.034 Byte große TypeScript-Datei mit den Gewichten.

Die TypeScript-Auswertung vom 30. Dezember 2026 verglich 16.384 zusätzliche Strahlen mit 98.304 Farbkanälen aus derselben Simulation. Die mittlere absolute Abweichung betrug 2,146 und das 95. Perzentil 5,947 auf der Skala von 0 bis 255. Das Spitzen-Signal-Rausch-Verhältnis betrug 38,59 dB. Die Messwerte beziehen sich nur auf diese Testverteilung. Bei der Auswahl der Netzvariante wurden Ergebnisse dieser Simulation berücksichtigt.

## Lokale Reproduktion

Mit den bereits verfügbaren Versionen Python 3.12, NumPy 2.3.5 und scikit-learn 1.8 sowie Node.js 22.24 ließ sich die Gewichtsdatei bytegleich neu erzeugen. Das Skript verweigert bereits vorhandene Zieldateien.

```bash
probe="$(mktemp -d)"
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 MKL_NUM_THREADS=1 \
  python3 tools/development/coast/learn.py "$probe/weights.ts" "$probe/test.f32"
cmp "$probe/weights.ts" src/zero/studio/coastalWeights.ts
node --import tsx tools/development/coast/validate.mjs "$probe/test.f32"
node --import tsx --test tests/coastalLight.test.ts
```
