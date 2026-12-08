# Estado actual

Actualizado: 08/12/2026.

## Dónde estamos

- Fork de `pablotenorio6/soloq-challenge` con el plan de la web profesional **aprobado por el usuario el 08/12/2026**. Reto: 07/12 17:00 → 08/01/2027 23:59. Objetivo: todo en la web antes del 20-22/12.
- Hechos los cimientos: `CLAUDE.md`, este archivo, `knowledge/`, tests (`tests/test_update.py`), `scripts/check.py` y el seguro `SOLOQ_CHAIN` en `.github/workflows/update.yml`.
- **u1 hecha (08/12)**: la web está partida en módulos ES (`docs/app.js` entrada con cabecera, aviso y pie; `docs/js/shared.js` datos, `?demo` y formato; `router.js` rutas por hash; `home.js` portada y ficha provisional del jugador; `rules.js` normas). Barra de pestañas fija arriba (Portada, Partidas, Pickem, Normas); la portada pinta lo mismo que antes más la etiqueta «Último» en la clasificación (el último con rango; los que no tienen rango no cuentan). `#/normas` se lee de `docs/data/rules.json`. `#/partidas`, `#/partida/<id>` y `#/pickem` muestran «Próximamente»; `#/jugador/<clave>` (clave = Riot ID en minúsculas, con `#` codificado como `%23`) enseña la ficha de la portada.
- **u3 hecha (08/12)**, antes que u2 porque u2 espera un OK del usuario. Solo web, con lo que ya trae `state.json`: cálculos en funciones puras en `docs/js/stats.js` (días en hora de España, oro/min, pentas, por rol, LP desde un momento, récords de partida, día con más partidas, campeón del grupo, cara a cara, partidas por día). En la portada: bloque «Hoy» (LP y partidas hoy y en 24 h), seis premios nuevos (más daño, más oro, mejor CS/min, partida más larga, más partidas en un día, campeón favorito del grupo; los de partida enlazan a `#/partida/<id>`), gráfica «Partidas por día» y «Cara a cara» (se oculta si nadie ha coincidido). En la ficha: Oro/min, Pentas, LP hoy y por rol partidas, winrate y KDA. `scripts/demo_data.py` añade roles secundarios, un cara a cara en contra y un día cargado (solo valores, ningún campo nuevo).
- **u2 hecha (08/12), sin base de datos** (decisión del usuario del 08/12; la parte A con base de datos externa, `ba75249`, se quitó). `#/pickem` (`docs/js/pickem.js`): formulario (quién apuesta —los 6 o «Otro»—, orden con subir/bajar, último, 3 duelos), «Copiar apuesta» y «Compartir»: un texto corto para WhatsApp con la apuesta codificada en la última línea (`PICKEM:v1:…:FIN`), que se manda por privado al organizador. Tras el cierre, «Apuestas cerradas; el destape sale en cuanto se carguen» hasta que exista `docs/data/picks.json`, y luego el destape con puntos en vivo. `docs/data/pickem.json` lleva cierre, jugadores, duelos y `revealed`. `?demo` y `?demo&pickem=cerrado` (`demo-picks.json`). Diseño en `knowledge/pickem.md`.
- **u4 hecha (08/12)**: recolector v2. `scripts/update.py` sigue siendo la entrada; el cliente de Riot pasa a `scripts/soloq/riot.py` (reintentos, 429 con `Retry-After`; `SOLOQ_MIN_INTERVAL` permite ir más despacio en local), `ingest.py` recorta partida y timeline, `store.py` escribe con `schema`. Cada pasada guarda hasta 20 partidas (≤ ~70 peticiones por pasada con las fijas) en `docs/data/matches/<id>.json` (10 jugadores sin PUUID, Riot ID + `participantId`, los del reto con `key`; equipos, bans, objetivos, runas, hechizos, objetos, `challenges` útiles) y `docs/data/timelines/<id>.json` (un frame por minuto con posición, oro, xp, nivel, cs y daño por jugador; kills con asistentes, edificios, placas, monstruos con posición; compras con su tiempo; orden de habilidades). `state.json` solo gana `meta.matchFiles`. La Action hace `git add docs/data`. Descargadas las 63 partidas del reto hasta el 08/12 21:32 (63/63, 3 pasadas locales con cupo 30 y la clave de Pablo; el cupo quedó luego en 20). Tamaños medidos en `knowledge/riot-api.md` (~62 KB por partida recortada; ~110 MB en Pages al final del reto si se mantiene el ritmo).
- **u5 hecha (08/12)**: cálculos y nota, solo con lo guardado (sin pedir nada a Riot). `scripts/soloq/derive.py` escribe `docs/data/derived/<id>.json` por partida (rival de línea por rol, o por posición entre los minutos 5 y 10 si Riot no da rol; diferencias de oro, CS y XP a los 10 y 15; CS a los 10; máxima ventaja de CS; muertes antes del 10; participación en kills; cuotas de daño; daño, oro, CS y visión por minuto; participación en dragones, barones, heraldos, larvas y Atakhan; kills y muertes con x, y y segundo; oro de equipo al 15) y `docs/data/stats.json` (por jugador: global, por campeón y por rol con todo el catálogo; mapas de kills y muertes en celdas de 500; tendencias por hora, día de la semana, día, tras derrota o victoria, lado, duración, por delante o detrás al 15, remontadas y tiradas; cara a cara; una fila por partida con KDA, CS, oro, daño, nota y MVP/ACE). `scripts/soloq/score.py`: nota 0-10 (explicada en `knowledge/score.md`), MVP y ACE. `update.py` lo corre tras cada ingest; a mano, `python scripts/derive.py`. Medido con 65 partidas: 0,3 s, `stats.json` 62 KB (simulado con 1.820: ~740 KB, no hace falta partirlo), `derived/` 7,5 KB por partida. Demo v2 en `docs/data/demo/` (131 partidas, 13 con timeline, nombres inventados).
- Web de pruebas del fork activa desde el 08/12 22:05: `https://mimuelas.github.io/soloq-challenge/` (secreto `RIOT_API_KEY` = la clave de Pablo, Pages por Actions, `SOLOQ_CHAIN=off`). Solo para pruebas: el grupo vota en la web de Pablo. Tras un push hay que lanzar la Action a mano (`gh workflow run update.yml -R mimuelas/soloq-challenge`).

## Decisiones del usuario (08/12)

- Web estática sin backend ni framework, sin excepciones: el pickem va sin base de datos (08/12).
- «Reproducir la partida» = recreación en el minimapa desde la timeline (Riot no da vídeo).
- Fuera: enlaces a op.gg, clips y vídeo.
- Pickem: se vota en la web de Pablo (la del fork es de pruebas), copiando la apuesta y mandándola por privado al organizador; puede apostar cualquiera del grupo; **cierre el domingo 13/12/2026 a las 23:59** (hora de España); apuestas y puntos aprobados: orden de los 6 (3 por puesto exacto, 1 a un puesto), último (5), duelos Teno–Pini en LP ganados, Hector–Ausini en partidas jugadas y Miguelo–Tostini en KDA (2 cada uno); máximo 29.
- Normas: las que hay (fechas, solo soloQ, compartir pantalla en Discord) y castigo al último «por decidir».
- Clave de Riot: el usuario le pregunta a Pablo por WhatsApp qué clave tiene y le pide permisos de colaborador; si es de 24 h, la personal la pide Pablo.
- A Pablo todo le llega por PR, fase a fase, con el OK del usuario en cada uno.

## Plan (unidades del pipeline, en este orden)

| # | Unidad | Qué deja |
|---|---|---|
| u1 ✅ | Esqueleto de páginas + normas | `docs/js/` con router por hash y navegación; `app.js` como módulo de portada sin cambiar lo que pinta; página `#/normas` |
| u2 ✅ | Pickem | Página `#/pickem` sin BD (copiar la apuesta como texto, destape y puntos tras el cierre) y `scripts/import_picks.py` → `docs/data/picks.json` |
| u3 ✅ | Estadísticas con lo que ya hay | Oro/min, pentas, premios nuevos, por rol, cara a cara, LP y partidas por día; solo web |
| u4 ✅ | Recolector v2 | Paquete `scripts/soloq/` (`riot`, `ingest`), `matches/<id>.json` y `timelines/<id>.json` con `schema`, relleno de las ya jugadas, la Action guarda `docs/data/` entero, tamaños reales medidos |
| u5 ✅ | Cálculos y nota | `derive.py` (rival de línea, diferencias a 10/15, mapas de muertes, agregados), `score.py` (nota 0-10, MVP/ACE), `stats.json`, datos de demo v2 |
| u6 | Historial y detalle | `#/partidas` con filtros y `#/partida/<id>` con Resumen · Estadísticas · Gráficas |
| u7 | Ficha a fondo | `#/jugador/<clave>`: todas las estadísticas, por campeón y rol, mapa de muertes, tendencias, premios nuevos, explicación de la nota |
| u8 | Reproductor | Pestaña Reproductor en la partida: minimapa, eventos, barra de tiempo, velocidades, gráfica de oro sincronizada |
| u9 | Jugando ahora | `live.py` (spectator-v5) y etiqueta en portada con «visto hace X min» |
| u10 | Repaso y PRs | Repaso en móvil, README, ramas limpias desde `upstream/main` listas para los PR (sin abrirlos) |

Detalle de cada pantalla y del catálogo de estadísticas: plan aprobado (`~/.claude/harness/pipeline/soloq-challenge/plan.md`). Estado de ejecución: `~/.claude/harness/pipeline/soloq-challenge/`.

## Pendiente

- **Usuario**: mandar a Pablo el WhatsApp (clave y permisos) y contar qué responde; pasar al grupo el enlace del pickem cuando esté en la web de Pablo; decidir el castigo (cuando se decida, va en `docs/data/rules.json`); confirmar que «último» es el último con rango y no quien sigue sin clasificar; OK a cada PR.
- **Antes del PR de u1**: `docs/data/rules.json` lo escribimos a mano (no lo genera la Action), así que ese PR tiene que llevarlo aunque la regla general excluya `docs/data/`; si no, `#/normas` da error en la web de Pablo.
- **Recoger las apuestas del pickem (organizador)**: pegar los mensajes recibidos en un `.txt` fuera del repo y, tras el cierre del 13/12 23:59, `python scripts/import_picks.py C:/ruta/apuestas.txt` (varios archivos o `-` para stdin; `--dry-run` para ver el resultado sin escribir). Escribe `docs/data/picks.json` y pone `revealed: true` en `docs/data/pickem.json`; commit de los dos en el repo donde se vote. Opciones y reglas en `knowledge/pickem.md`.
- **Pickem**: `docs/data/pickem.json` y `docs/data/demo-picks.json` se escriben a mano y el PR del pickem tiene que llevarlos (como `rules.json`). Para votar el 13/12 como tarde, el PR del pickem tiene que estar en la web de Pablo antes.
- **Siguiente unidad**: u6 (historial y detalle; lee `stats.json` → `rows` y `derived/<id>.json`). En el PR del recolector y los cálculos a Pablo van `scripts/soloq/` (con `derive.py` y `score.py`), `scripts/update.py`, `scripts/derive.py`, el workflow y los tests; sin `docs/data/`: su Action rellena sus partidas en ~4 pasadas.
- **Sin datos**: los LP exactos de cada partida (Riot no los da; «Hoy» sale de las lecturas de rango).
- **Clave de Riot**: se usa la de Pablo (Bitwarden «Riot API key - soloq-challenge (Pablo)»); no se sabe si caduca a las 24 h (se verá el 09/12 hacia las 21:00). El pickem se vota en la web de Pablo: con el cierre el 13/12, el PR del pickem tiene que entrar antes.
- **Sin confirmar**: que spectator-v5 responda con la clave (frame cada 60 s, posiciones y tamaños ya medidos en u4).
