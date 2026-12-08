# Estado actual

Actualizado: 08/12/2026.

## Dónde estamos

- Fork de `pablotenorio6/soloq-challenge` con el plan de la web profesional **aprobado por el usuario el 08/12/2026**. Reto: 07/12 17:00 → 08/01/2027 23:59. Objetivo: todo en la web antes del 20-22/12.
- Hechos los cimientos: `CLAUDE.md`, este archivo, `knowledge/`, tests (`tests/test_update.py`), `scripts/check.py` y el seguro `SOLOQ_CHAIN` en `.github/workflows/update.yml`.
- **u1 hecha (08/12)**: la web está partida en módulos ES (`docs/app.js` entrada con cabecera, aviso y pie; `docs/js/shared.js` datos, `?demo` y formato; `router.js` rutas por hash; `home.js` portada y ficha provisional del jugador; `rules.js` normas). Barra de pestañas fija arriba (Portada, Partidas, Pickem, Normas); la portada pinta lo mismo que antes más la etiqueta «Último» en la clasificación (el último con rango; los que no tienen rango no cuentan). `#/normas` se lee de `docs/data/rules.json`. `#/partidas`, `#/partida/<id>` y `#/pickem` muestran «Próximamente»; `#/jugador/<clave>` (clave = Riot ID en minúsculas, con `#` codificado como `%23`) enseña la ficha de la portada.
- **u3 hecha (08/12)**, antes que u2 porque u2 espera un OK del usuario. Solo web, con lo que ya trae `state.json`: cálculos en funciones puras en `docs/js/stats.js` (días en hora de España, oro/min, pentas, por rol, LP desde un momento, récords de partida, día con más partidas, campeón del grupo, cara a cara, partidas por día). En la portada: bloque «Hoy» (LP y partidas hoy y en 24 h), seis premios nuevos (más daño, más oro, mejor CS/min, partida más larga, más partidas en un día, campeón favorito del grupo; los de partida enlazan a `#/partida/<id>`), gráfica «Partidas por día» y «Cara a cara» (se oculta si nadie ha coincidido). En la ficha: Oro/min, Pentas, LP hoy y por rol partidas, winrate y KDA. `scripts/demo_data.py` añade roles secundarios, un cara a cara en contra y un día cargado (solo valores, ningún campo nuevo).
- **u2 parte A hecha (08/12)**: todo el pickem salvo el proyecto de Supabase. `supabase/schema.sql` (tablas con RLS y sin acceso directo; funciones `pickem_status`, `pickem_submit`, `pickem_mine`, `pickem_reveal`; cierre 13/12 23:59; códigos solo como hash con sal), `scripts/pickem_codes.py` (genera los 12 códigos y el SQL de alta fuera del repo), `scripts/export_picks.py` (volcado a `docs/data/picks.json`) y la página `#/pickem` (`docs/js/pickem.js`): votar con código, quién ha votado, cuenta atrás, y tras el cierre el destape con puntos en vivo. `docs/data/pickem.json` va con `url`/`anonKey` vacíos, así que la web dice «La votación abre en breve». `?demo` enseña la votación abierta y `?demo&pickem=cerrado` el destape. Diseño, puntos y duelos en `knowledge/pickem.md`.
- **u4 hecha (08/12)**: recolector v2. `scripts/update.py` sigue siendo la entrada; el cliente de Riot pasa a `scripts/soloq/riot.py` (reintentos, 429 con `Retry-After`; `SOLOQ_MIN_INTERVAL` permite ir más despacio en local), `ingest.py` recorta partida y timeline, `store.py` escribe con `schema`. Cada pasada guarda hasta 20 partidas (≤ ~70 peticiones por pasada con las fijas) en `docs/data/matches/<id>.json` (10 jugadores sin PUUID, Riot ID + `participantId`, los del reto con `key`; equipos, bans, objetivos, runas, hechizos, objetos, `challenges` útiles) y `docs/data/timelines/<id>.json` (un frame por minuto con posición, oro, xp, nivel, cs y daño por jugador; kills con asistentes, edificios, placas, monstruos con posición; compras con su tiempo; orden de habilidades). `state.json` solo gana `meta.matchFiles`. La Action hace `git add docs/data`. Descargadas las 63 partidas del reto hasta el 08/12 21:32 (63/63, 3 pasadas locales con cupo 30 y la clave de Pablo; el cupo quedó luego en 20). Tamaños medidos en `knowledge/riot-api.md` (~62 KB por partida recortada; ~110 MB en Pages al final del reto si se mantiene el ritmo).
- En el fork la variable `SOLOQ_CHAIN=off` ya está puesta, pero la Action sigue sin activar: sin Pages y sin secreto `RIOT_API_KEY`. La web de pruebas (`https://mimuelas.github.io/soloq-challenge/`) no existe todavía.

## Decisiones del usuario (08/12)

- Web estática sin backend ni framework; única excepción, el voto del pickem (Supabase) mientras estén abiertas las apuestas.
- «Reproducir la partida» = recreación en el minimapa desde la timeline (Riot no da vídeo).
- Fuera: enlaces a op.gg, clips y vídeo.
- Pickem: se vota desde la web con código personal; votan los 6 jugadores y el resto del grupo (6 códigos con nombre + 6 de sobra sin nombre); **cierre el domingo 13/12/2026 a las 23:59** (hora de España; movido del viernes 11/12 el 08/12); los códigos no se reparten hasta que el usuario lo vea funcionar; hasta el cierre se ve quién ha votado pero no qué; al cierre, volcado a `docs/data/picks.json`.
- Normas: las que hay (fechas, solo soloQ, compartir pantalla en Discord) y castigo al último «por decidir».
- Clave de Riot: el usuario le pregunta a Pablo por WhatsApp qué clave tiene y le pide permisos de colaborador; si es de 24 h, la personal la pide Pablo.
- A Pablo todo le llega por PR, fase a fase, con el OK del usuario en cada uno.

## Plan (unidades del pipeline, en este orden)

| # | Unidad | Qué deja |
|---|---|---|
| u1 ✅ | Esqueleto de páginas + normas | `docs/js/` con router por hash y navegación; `app.js` como módulo de portada sin cambiar lo que pinta; página `#/normas` |
| u2 (A ✅, B pendiente) | Pickem | Proyecto Supabase, `supabase/schema.sql`, página `#/pickem` (votar con código, quién ha votado, destape y puntos tras el cierre), script de volcado a `docs/data/picks.json` |
| u3 ✅ | Estadísticas con lo que ya hay | Oro/min, pentas, premios nuevos, por rol, cara a cara, LP y partidas por día; solo web |
| u4 ✅ | Recolector v2 | Paquete `scripts/soloq/` (`riot`, `ingest`), `matches/<id>.json` y `timelines/<id>.json` con `schema`, relleno de las ya jugadas, la Action guarda `docs/data/` entero, tamaños reales medidos |
| u5 | Cálculos y nota | `derive.py` (rival de línea, diferencias a 10/15, mapas de muertes, agregados), `score.py` (nota 0-10, MVP/ACE), `stats.json`, datos de demo v2 |
| u6 | Historial y detalle | `#/partidas` con filtros y `#/partida/<id>` con Resumen · Estadísticas · Gráficas |
| u7 | Ficha a fondo | `#/jugador/<clave>`: todas las estadísticas, por campeón y rol, mapa de muertes, tendencias, premios nuevos, explicación de la nota |
| u8 | Reproductor | Pestaña Reproductor en la partida: minimapa, eventos, barra de tiempo, velocidades, gráfica de oro sincronizada |
| u9 | Jugando ahora | `live.py` (spectator-v5) y etiqueta en portada con «visto hace X min» |
| u10 | Repaso y PRs | Repaso en móvil, README, ramas limpias desde `upstream/main` listas para los PR (sin abrirlos) |

Detalle de cada pantalla y del catálogo de estadísticas: plan aprobado (`~/.claude/harness/orq/personal/soloq-plan-web-profesional/plan.md`). Estado de ejecución: `~/.claude/harness/pipeline/soloq-challenge/`.

## Pendiente

- **Usuario**: mandar a Pablo el WhatsApp (clave y permisos) y contar qué responde; repartir los códigos del pickem cuando existan; decidir el castigo (cuando se decida, va en `docs/data/rules.json`); confirmar que «último» es el último con rango y no quien sigue sin clasificar; OK a cada PR.
- **Antes del PR de u1**: `docs/data/rules.json` lo escribimos a mano (no lo genera la Action), así que ese PR tiene que llevarlo aunque la regla general excluya `docs/data/`; si no, `#/normas` da error en la web de Pablo.
- **u2 parte B (espera la orden del usuario; está decidiendo si el pickem lleva base de datos o se vuelca a mano a `picks.json`)**: crear el proyecto de Supabase en la organización `bwenger` (eu-central-1), aplicar `supabase/schema.sql`, generar los códigos y dar de alta a los votantes, guardar los códigos en Bitwarden y rellenar `docs/data/pickem.json`. Pasos exactos en `knowledge/pickem.md`.
- **Pickem, sin confirmar con el usuario**: los tres duelos y el sistema de puntos (`knowledge/pickem.md`); `docs/data/pickem.json` y `docs/data/demo-picks.json` se escriben a mano y el PR del pickem tiene que llevarlos (como `rules.json`).
- **Siguiente unidad**: u5 (cálculos y nota sobre `matches/` y `timelines/`). En el PR del recolector a Pablo van `scripts/soloq/`, `scripts/update.py`, el workflow y los tests; sin `docs/data/`: su Action rellena sus partidas en ~4 pasadas.
- **Fuera de u3 por falta de datos** (llegan con u4/u5): los LP exactos de cada partida (Riot no los da; «Hoy» sale de las lecturas de rango) y todo lo que pide la partida entera o la timeline (rival de línea, diferencias a los 10/15, objetivos).
- **Clave de pruebas**: hace falta una clave de desarrollo de Riot (24 h) para u4 en adelante y para activar la web de pruebas del fork (Pages + workflow + secreto). Mientras no haya web de pruebas pública, el pickem solo se puede votar cuando esté en la de Pablo: con el cierre el 13/12, o se activa la del fork o el PR 1 tiene que entrar el 11-12/12.
- **Sin confirmar**: que spectator-v5 responda con la clave (frame cada 60 s, posiciones y tamaños ya medidos en u4).
