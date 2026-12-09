# soloq-challenge (fork de mimuelas)

Web del reto de soloQ (LoL, EUW, 6 jugadores, 07/12/2026 → 08/01/2027 23:59). Fork de `pablotenorio6/soloq-challenge`: `origin` = este fork, `upstream` = Pablo. La web en directo que usa el grupo es la de Pablo (`https://pablotenorio6.github.io/soloq-challenge/`); la de este fork (`https://mimuelas.github.io/soloq-challenge/`) es la de pruebas.

Estado y plan: `docs/estado-actual.md` (se lee al empezar y se actualiza en el mismo commit que el cambio).

## Reglas

- **Nada va al repo de Pablo sin el OK del usuario.** Le llega por PR, fase a fase. La rama de cada PR sale de `upstream/main` y lleva **solo código**: nunca `docs/data/` (sus datos los genera su Action), ni `CLAUDE.md`, `docs/estado-actual.md` o `knowledge/`.
- Ningún mensaje al grupo de WhatsApp ni a Pablo sin el OK del usuario.
- Sin enlaces a op.gg ni a webs de terceros: todo sale de la API de Riot y de Data Dragon. Excepción, los clips (decisión del usuario, 09/12): enlaces incrustados de Medal, YouTube, Twitch, TikTok o Streamable dados de alta con un formulario de Google de la cuenta profesional del usuario (`config.json` → `clipsForm`; respuestas en una hoja publicada como CSV, `clipsCsv`, que lee `scripts/soloq/clips.py` en cada pasada).
- Código, comentarios, commits, ramas y logs nuevos **en inglés**; los textos que ve el usuario en la web, en español. Lo que ya escribió Pablo en español no se reescribe.
- Antes de sincronizar con Pablo: `git fetch upstream && git merge --ff-only upstream/main` cuando el fork no tenga commits propios de datos; si diverge por datos (`docs/data/state.json`), mandan los del fork en el fork y los de Pablo en Pablo.
- AWS nunca.

## Stack (no se cambia)

- **Recolector**: Python 3.10+, solo biblioteca estándar. Entrada `scripts/update.py` (la llama la Action); lo nuevo, en el paquete `scripts/soloq/`.
- **Web**: `docs/` servido tal cual por GitHub Pages. HTML + CSS + JS sin dependencias ni paso de compilación; lo nuevo en módulos ES bajo `docs/js/`, con rutas por hash (`#/partidas`, `#/partida/<id>`, `#/jugador/<clave>`, `#/pickem`, `#/normas`).
- **Datos**: archivos JSON en `docs/data/` que escribe la Action (`.github/workflows/update.yml`, cada 20 min en el repo de Pablo).
- Sin piezas externas: el pickem se vota copiando un texto en la web y mandándolo por privado; el organizador lo importa con `scripts/import_picks.py` a `docs/data/picks.json`. La única pieza externa es el formulario de los clips.

## Contrato de datos

| Archivo | Contenido | Regla |
|---|---|---|
| `docs/data/state.json` | clasificación, rangos, resumen de partidas; `live` (quién estaba en partida en la última pasada, de `scripts/soloq/live.py`: `key`, `championId`, `queueId`, `soloQ`, `gameStart`, `gameLength`, `seenAt`; lista vacía si nadie juega) | **solo se añaden campos**: la web vieja de Pablo debe seguir funcionando con el archivo nuevo |
| `docs/data/stats.json` | agregados por jugador (global, por campeón, por rol), mapas de kills y muertes, tendencias, cara a cara y una fila compacta por partida (`rows`, la más nueva primero) | derivado; lo rehace `scripts/soloq/derive.py` en cada pasada |
| `docs/data/derived/<matchId>.json` | lo calculado de una partida: rival de línea, diferencias a 10/15, cuotas, por minuto, objetivos, kills y muertes con posición, oro de equipo al 15, nota, MVP/ACE | derivado; lleva `derivedVersion` y `scoreVersion`; se rehace entero sin tocar `matches/` |
| `docs/data/matches/<matchId>.json` | la partida entera tal como se descargó (10 jugadores, equipos) | inmutable; lleva `schema` y se rehace solo si la versión es vieja |
| `docs/data/timelines/<matchId>.json` | timeline recortada para el reproductor | igual |
| `docs/data/pickem.json` | cierre, jugadores y categorías del pickem (`categories`; los duelos se quitaron el 09/12); `revealed` | a mano; `revealed` lo pone `import_picks.py` |
| `docs/data/clips.json` | clips del formulario (`url`, `platform`, `players` por `key`, `title`, `by`, `at`) | derivado; lo rehace `scripts/soloq/clips.py` en cada pasada desde el CSV de la hoja; `state.json` → `meta.clips` dice cuántos hay (sin clips no se pide) |
| `docs/data/picks.json` | apuestas del pickem tras el cierre | volcado de los textos importados con `scripts/import_picks.py` |

- Nunca se guarda el PUUID (cambia con cada clave de Riot): los jugadores se identifican por `key` (Riot ID en minúsculas) y los participantes por Riot ID + `participantId`.
- Descargar (`ingest`) y calcular (`derive`) van separados: una estadística nueva se calcula sobre lo ya guardado, sin pedir nada a Riot.
- Los campos de Riot se tratan como opcionales (el objeto `challenges` trae campos sin documentar y tipos cambiados).
- Lo calculado va aparte, en `derived/`, y no dentro de `matches/`: así lo descargado sigue igual byte a byte y `derive` puede rehacer su carpeta entera. `scripts/update.py` corre `derive` tras cada ingest (también sin clave); a mano, `python scripts/derive.py` (o `--data-dir docs/data/demo --state docs/data/demo.json`). Escribe solo los archivos que cambian. Nota de partida: `knowledge/score.md`.
- `?demo` lee `docs/data/demo.json`; la demo v2 (`docs/data/demo/`: `matches/`, `timelines/` de las 12 últimas y del remake, `derived/`, `stats.json`) la genera `scripts/demo_data.py` con nombres inventados. Sus fechas no van desplazadas: quien la lea aplica el mismo desplazamiento que `shiftDemo` en `docs/js/shared.js`.
- Formato de `matches/` y `timelines/`: el de `scripts/soloq/ingest.py` (`trim_match`, `trim_timeline`); cambiarlo es subir `MATCH_SCHEMA` o `TIMELINE_SCHEMA` en `scripts/soloq/store.py`, y el recolector rehace los viejos a razón de `MAX_DETAIL_MATCHES` partidas por pasada. `state.json` lleva `meta.matchFiles` (guardadas y pendientes). La compatibilidad de `state.json` la vigila `tests/test_ingest.py` contra `tests/fixtures/state_shape_old.json`.

## Checks

```
python scripts/check.py
```

Corre los tests (`python -m unittest discover -s tests`) y la comprobación de sintaxis de todo el JS de `docs/`. En verde antes de cada commit. Lo visual se comprueba abriendo `docs/` en local (`python -m http.server 8000 --directory docs`, y `?demo`) en escritorio y móvil.

## Secretos y configuración de GitHub

- `RIOT_API_KEY`: secreto de Actions de cada repo; en local, variable de entorno. Nunca en un archivo del repo. La clave de desarrollo caduca cada 24 h.
- `SOLOQ_LIVE=off` (variable de entorno) apaga «Jugando ahora» (spectator-v5, una petición por jugador y pasada); por defecto va encendido.
- Variable de Actions `SOLOQ_CHAIN=off` en el fork: apaga el cron y la cadena de 20 min (aquí la Action solo corre con push o a mano). En el repo de Pablo no existe y todo sigue igual.
- `docs/` entero es público (lo publica Pages), incluido `docs/estado-actual.md`.

## Git

`git fetch && git status -sb` antes de commitear. `git add <archivo>` uno a uno (nunca `-A` ni `.`), encadenado: `git add … && git commit -m "tipo: description" && git push`. Una línea en inglés, sin body ni trailers. Tipos: `feat`, `fix`, `refactor`, `test`, `docs`, `chore`. Directo a `main` del fork.

## Conocimiento

Temas: `knowledge/riot-api.md` (claves, límites, qué trae match-v5 y la timeline, política), `knowledge/github.md` (Pages, Actions en forks), `knowledge/pickem.md` (pickem sin BD: formato del texto, puntos, cómo importar las apuestas), `knowledge/score.md` (nota de partida 0-10, pesos por rol y su porqué, MVP/ACE), `knowledge/google-forms.md` (formulario y hoja de los clips: dónde están, publicar, CSV).
