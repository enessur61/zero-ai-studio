# Mundbewegung aus deutschen Rollenaufnahmen

## Verwendung

Das lokale Dialog-Storyboard liest vor der Bildausgabe für jede verknüpfte eSpeak-Figur die fertige, zeitlich angepasste Tonspur. Ein kleines neuronales Netz schätzt pro freigegebenem Bild die Lippenform aus dem Frequenzspektrum. Die Regie mischt diese Information mit der deutschen Textannäherung. Die Zuordnung zur Figur folgt ausschließlich der geprüften Sprecherzeit. Eine vorhandene Phonemspur hat Vorrang.

Das Modell erzeugt acht Steuerwerte für die 3D-Figur. Es erkennt weder Wörter noch Sprecher. Ein aktives Messfenster von 25 ms muss vollständig im zugeordneten Bild liegen. Ohne nachgewiesenen Rollenmix, bei Stille und im Übergang zwischen Rollen darf das Netz keine Bewegung freigeben. Die Auswertung geschieht lokal auf den bereits dekodierten Samples. Keine Aufnahme wird für das Training gelesen. Die Testdaten wurden separat und rein synthetisch erzeugt.

## Herkunft und Messung vom 30. Dezember 2026

Die Eingabe umfasst 32 logarithmische Frequenzbänder. Das Netz hat zwei verdeckte Schichten mit 32 und 16 ReLU-Knoten. Die acht Ausgaben repräsentieren Lippenschluss, Zähne, gespreizte Lippen, offenen Kiefer, runden Vokal, engen Vokal, Sch-Laut und eine entspannte Stellung. Die Form „Lippenschluss“ wurde anhand von M-Lauten trainiert. Kurze Verschlusslaute in natürlicher Sprache sind dadurch nicht zuverlässig erkannt.

Alle 480 synthetischen Test- und Trainingsdateien erzeugte das vorhandene Paket eSpeak NG 1.0.2 mit zehn deutschen Stimmen, je sechs Tempo- und Tonhöhenkombinationen und acht Lautgruppen. Alle Aufnahmen von m4 und f4 blieben außerhalb des Trainings. Aus den acht übrigen Stimmen entstanden 24.576 Trainingsfenster einschließlich der internen Validierungsmenge. Keine externen Gewichte, Nutzeraufnahmen oder heruntergeladenen Trainingsdaten.

| Abtastrate | Alle korrekt eingeordnet | Nach Schwellenwert übernommen | Davon korrekt |
| --- | ---: | ---: | ---: |
| 22.050 Hz | 11.155 von 11.228 | 11.163 | 11.116 |
| 44.100 Hz | 11.155 von 11.228 | 11.163 | 11.116 |
| 48.000 Hz | 11.148 von 11.228 | 11.167 | 11.117 |

Die Laufzeitprüfung verwendet die tatsächlich ausgelieferten gerundeten Parameter. Die zweite und dritte Zeile messen dieselben Testfenster nach linearer Abtastratenwandlung. Die Fenster überlappen sich und enthalten isolierte Laute. Die Ergebnisse sind kein Maß für die Genauigkeit von Lippensynchronisation im fertigen Film. Der Schwellenwert 0,70 ist eine Mischregel und kein kalibrierter Vertrauenswert.

## Reproduktion für die Entwicklung

Mit Node 22.24.0, den bestehenden npm-Abhängigkeiten, NumPy 2.3.5 und scikit-learn 1.8.0. Die Befehle verwenden ein neues Arbeitsverzeichnis und greifen nicht auf den Projekt- oder Medienspeicher zu. Parameter können sich mit anderer Bibliotheks- oder CPU-Version unterscheiden.

~~~sh
probe=$(mktemp -d)
node tools/development/speech/vowels.mjs "$probe/phones"
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 MKL_NUM_THREADS=1 python3 tools/development/speech/learn.py "$probe/phones" "$probe/weights.ts"
cmp "$probe/weights.ts" src/zero/studio/speechWeights.ts
node --import tsx tools/development/speech/validate.mjs "$probe/phones"
~~~

SHA-256 von `speechWeights.ts` bei dieser Prüfung

`e5cd60599b08df88009aeb28cf8699364a1ef63db3a732855ff4d90d2cc93c74`
