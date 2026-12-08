# soloq-challenge (fork de mimuelas)

Web del reto de soloQ (LoL, EUW, 6 jugadores, 07/12/2026 → 08/01/2027 23:59). Fork de `pablotenorio6/soloq-challenge`: `origin` = este fork, `upstream` = Pablo. La web en directo que usa el grupo es la de Pablo (`https://pablotenorio6.github.io/soloq-challenge/`); la de este fork (`https://mimuelas.github.io/soloq-challenge/`) es la de pruebas.

Estado y plan: `docs/estado-actual.md` (se lee al empezar y se actualiza en el mismo commit que el cambio).

## Reglas

- **Nada va al repo de Pablo sin el OK del usuario.** Le llega por PR, fase a fase. La rama de cada PR sale de `upstream/main` y lleva **solo código**: nunca `docs/data/` (sus datos los genera su Action), ni `CLAUDE.md`, `docs/estado-actual.md` o `knowledge/`.
- Ningún mensaje al grupo de WhatsApp ni a Pablo sin el OK del usuario.
- Sin enlaces a op.gg ni a webs de terceros: todo sale de la API de Riot y de Data Dragon. Sin clips ni vídeo (fase posterior).
- Código, comentarios, commits, ramas y logs nuevos **en inglés**; los textos que ve el usuario en la web, en español. Lo que ya escribió Pablo en español no se reescribe.
- Antes de sincronizar con Pablo: `git fetch upstream && git merge --ff-only upstream/main` cuando el fork no tenga commits propios de datos; si diverge por datos (`docs/data/state.json`), mandan los del fork en el fork y los de Pablo en Pablo.
- AWS nunca.

## Stack (no se cambia)

- **Recolector**: Python 3.10+, solo biblioteca estándar. Entrada `scripts/update.py` (la llama la Action); lo nuevo, en el paquete `scripts/soloq/`.
- **Web**: `docs/` servido tal cual por GitHub Pages. HTML + CSS + JS sin dependencias ni paso de compilación; lo nuevo en módulos ES bajo `docs/js/`, con rutas por hash (`#/partidas`, `#/partida/<id>`, `#/jugador/<clave>`, `#/pickem`, `#/normas`).
- **Datos**: archivos JSON en `docs/data/` que escribe la Action (`.github/workflows/update.yml`, cada 20 min en el repo de Pablo).
- Sin piezas externas: el pickem se vota copiando un texto en la web y mandándolo por privado; el organizador lo importa con `scripts/import_picks.py` a `docs/data/picks.json`.

## Contrato de datos

| Archivo | Contenido | Regla |
|---|---|---|
| `docs/data/state.json` | clasificación, rangos, resumen de partidas | **solo se añaden campos**: la web vieja de Pablo debe seguir funcionando con el archivo nuevo |
| `docs/data/stats.json` | agregados por jugador y fila compacta por partida | derivado; se puede regenerar entero |
| `docs/data/matches/<matchId>.json` | la partida entera (10 jugadores, equipos, derivados) | inmutable; lleva `schema` y se rehace solo si la versión es vieja |
| `docs/data/timelines/<matchId>.json` | timeline recortada para el reproductor | igual |
| `docs/data/pickem.json` | cierre, jugadores y duelos del pickem; `revealed` | a mano; `revealed` lo pone `import_picks.py` |
| `docs/data/picks.json` | apuestas del pickem tras el cierre | volcado de los textos importados con `scripts/import_picks.py` |

- Nunca se guarda el PUUID (cambia con cada clave de Riot): los jugadores se identifican por `key` (Riot ID en minúsculas) y los participantes por Riot ID + `participantId`.
- Descargar (`ingest`) y calcular (`derive`) van separados: una estadística nueva se calcula sobre lo ya guardado, sin pedir nada a Riot.
- Los campos de Riot se tratan como opcionales (el objeto `challenges` trae campos sin documentar y tipos cambiados).
- Formato de `matches/` y `timelines/`: el de `scripts/soloq/ingest.py` (`trim_match`, `trim_timeline`); cambiarlo es subir `MATCH_SCHEMA` o `TIMELINE_SCHEMA` en `scripts/soloq/store.py`, y el recolector rehace los viejos a razón de `MAX_DETAIL_MATCHES` partidas por pasada. `state.json` lleva `meta.matchFiles` (guardadas y pendientes). La compatibilidad de `state.json` la vigila `tests/test_ingest.py` contra `tests/fixtures/state_shape_old.json`.

## Checks

```
python scripts/check.py
```

Corre los tests (`python -m unittest discover -s tests`) y la comprobación de sintaxis de todo el JS de `docs/`. En verde antes de cada commit. Lo visual se comprueba abriendo `docs/` en local (`python -m http.server 8000 --directory docs`, y `?demo`) en escritorio y móvil.

## Secretos y configuración de GitHub

- `RIOT_API_KEY`: secreto de Actions de cada repo; en local, variable de entorno. Nunca en un archivo del repo. La clave de desarrollo caduca cada 24 h.
- Variable de Actions `SOLOQ_CHAIN=off` en el fork: apaga el cron y la cadena de 20 min (aquí la Action solo corre con push o a mano). En el repo de Pablo no existe y todo sigue igual.
- `docs/` entero es público (lo publica Pages), incluido `docs/estado-actual.md`.

## Git

`git fetch && git status -sb` antes de commitear. `git add <archivo>` uno a uno (nunca `-A` ni `.`), encadenado: `git add … && git commit -m "tipo: description" && git push`. Una línea en inglés, sin body ni trailers. Tipos: `feat`, `fix`, `refactor`, `test`, `docs`, `chore`. Directo a `main` del fork.

## Conocimiento

Temas: `knowledge/riot-api.md` (claves, límites, qué trae match-v5 y la timeline, política), `knowledge/github.md` (Pages, Actions en forks), `knowledge/pickem.md` (pickem sin BD: formato del texto, puntos, cómo importar las apuestas).
