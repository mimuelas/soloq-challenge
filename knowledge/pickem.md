# Pickem (apuestas del reto)

## Diseño y por qué

- Sin base de datos ni servicio externo: es una web entre amigos con pocos participantes, y una BD solo añadía alta de proyecto, códigos personales y una pieza más que mantener. Se vota en la web de Pablo; la del fork es de pruebas. (decisión del usuario, 08/12/2026)
- Descartado: Supabase (u2 parte A, `ba75249`: RPC con códigos con hash y RLS, probado en un Postgres 18 local; el proyecto iba a ir a la organización `bwenger` por cupo de proyectos gratuitos); se quitó en u2b el 08/12/2026 por la decisión de arriba.
- Flujo: `#/pickem` es un formulario (quién apuesta —los 6 o «Otro» con nombre libre—, orden de los 6 con subir/bajar, último, 3 duelos). «Copiar apuesta» copia un texto corto legible con la apuesta codificada en la última línea; «Compartir» usa `navigator.share` si existe. Quien apuesta se lo manda por privado a los organizadores, **Teno o Miguelo** (los nombra la web). Sin códigos. El borrador queda en `localStorage` del móvil. (`docs/js/pickem.js`, 08/12/2026)
- Línea codificada: `PICKEM:v1:<base64url del JSON {v, n, r, l, d, t}>:FIN`. `n` nombre, `r` orden (nombres, del primero al último), `l` último, `d` ganador de cada duelo (nombres, en el orden de `pickem.json`), `t` segundos epoch al copiar. Nombres y no claves para que sea corta (~200 caracteres); `:FIN` marca el final, así que espacios o saltos que meta el chat dentro del código no la rompen. (`docs/js/pickem.js`, `scripts/import_picks.py`, 08/12/2026)
- El portapapeles de Chrome en Windows devuelve el texto con `\r\n`; el importador lo acepta. (prueba de ida y vuelta, 08/12/2026)
- Cierre: domingo 13/12/2026 23:59 hora de España = `2026-12-13T23:59:59+01:00` (movido del viernes 11/12 el 08/12/2026), en `docs/data/pickem.json` → `closesAt`. (brief u2b, 08/12/2026)
- `docs/data/pickem.json` (a mano): `closesAt`, `revealed`, `players` (`key` = Riot ID en minúsculas, `name`) y `duels` (`id`, `a`, `b`, `metric` = `lp` | `games` | `kda`, `label`). Los nombres tienen que coincidir exactamente con los del texto. (08/12/2026)
- `revealed: true` significa «`picks.json` existe» y lo pone el importador la primera vez que lo escribe (antes o después del cierre): la web solo pide `picks.json` con esa marca, así no hay 404 en la consola en cada visita. (08/12/2026; antes solo se miraba tras el cierre, cambiado el 08/12/2026 para enseñar las apuestas recibidas)
- Duelos: Teno vs Pini en LP ganados, Hector vs Ausini en partidas jugadas, Miguelo vs Tostini en KDA. Métrica distinta del rango para que no repitan lo que ya dice el orden. (aprobado por el usuario, 08/12/2026)
- Puntos: 3 por puesto exacto y 1 a un puesto; 5 por acertar el último; 2 por duelo (empate: nadie). Máximo 29. Desempate: más exactos, luego quien apostó antes (`votedAt` = `t` del texto). Durante el reto se calculan con la clasificación del momento (`store.view.order`; el «último» es `lastPlace`, el último con rango). (aprobado por el usuario, 08/12/2026)

## Estados de `#/pickem`

1. Antes del cierre → formulario, cuenta atrás, «Cómo se vota» y «Cómo se puntúa»; si ya hay `picks.json` (`revealed`), debajo «Apuestas recibidas (N)» con la apuesta entera de cada uno (orden, último, duelos), visible para todos y sin puntos hasta el cierre.
2. Cerrado y `revealed: false` (o sin `picks.json`) → «Apuestas cerradas: el destape sale en cuanto se carguen».
3. Cerrado con `picks.json` → clasificación del pickem y tarjeta de cada apuesta con puntos en vivo.
- `?demo` enseña el formulario con las apuestas de `docs/data/demo-picks.json` como recibidas y `?demo&pickem=cerrado` el destape (mismo formato que `picks.json`).

## Recoger las apuestas (organizadores: Teno y Miguelo)

1. Pegar en un archivo de texto fuera del repo los mensajes recibidos (vale el chat entero con fechas y otros mensajes alrededor).
2. `python scripts/import_picks.py <archivo>.txt [otro.txt …]` (o por stdin con `-`); antes del cierre, con `--before-close` (sin él se niega, porque `picks.json` es público en cuanto se sube y la web lo enseña). Valida los 6 nombres exactos y sin repetir, último y duelos. Con alguna inválida no escribe nada (`--skip-invalid` para escribir las buenas); las copiadas después del cierre se saltan (`--allow-late` las acepta). `--dry-run` enseña el resultado sin escribir.
3. **Incremental**: junta lo nuevo con las apuestas que ya hay en `picks.json`, así que se puede importar según llegan, y volver a pegar un texto ya importado no cambia el resultado (si ese nombre mandó varias apuestas, avisa de que se queda con la última). Antes de importar, `git pull` (la Action commitea datos cada 20 min y Teno y Miguelo pueden importar a la vez). Una apuesta por nombre (sin distinguir mayúsculas ni espacios): gana la de `t` más reciente (a igual `t`, la del texto nuevo), avisando. `--fresh` ignora el `picks.json` que haya.
4. Escribe `docs/data/picks.json` y pone `revealed: true` en `docs/data/pickem.json`; commit de los dos. Desde ese push la web enseña las apuestas recibidas (antes del cierre) o el destape (después). (08/12/2026)

## Prueba hecha (08/12/2026)

- Ida y vuelta: texto copiado de la web (Chrome, portapapeles) dentro de un chat con ruido → `import_picks.py` → `picks.json` → destape en la web con 14 puntos (7 orden + 5 último + 2 duelos), los mismos que un cálculo aparte con la clasificación de ese momento. 0 errores de consola en formulario, cerrado sin apuestas y destape demo, a 1280 y 390 px.
- Apuestas recibidas antes del cierre (08/12/2026): `picks.json` de 2 apuestas hecho con `import_picks.py --before-close` en una copia de `docs/` → «Apuestas recibidas (2)» bajo el formulario; sin `picks.json`, sin sección y sin pedirlo. 0 errores de consola a 390 y 1280 px, también en `?demo`.

## Pickem v2: categorías (09/12/2026)

- Pini pidió en el grupo (audio del 09/12, 12:42) quitar los duelos 1 contra 1 y poner categorías «entre todos» (mejor KDA, revelación, decepción…); el usuario aprobó 7 y añadió daño y farm. Manda sobre las líneas de duelos de arriba. (grupo de WhatsApp y aprobación del usuario por el frente, 09/12/2026)
- `pickem.json` lleva `categories` (`id`, `metric`, `label`, `hint` opcional) en vez de `duels`; 9 categorías: `lp` LP ganados, `games` partidas, `kda` KDA, `dpm` daño a campeones por minuto, `cspm` CS por minuto, `mvp` MVPs (de `stats.json`), `tilt` peor racha de derrotas, `climb` revelación y `fall` decepción (puestos que sube o baja entre el cierre del pickem y ahora, con la posición al cierre sacada de `history`; si nadie se mueve, nadie puntúa). Se elige 1 de los 6 en cada una. (`docs/js/pickem.js`, 09/12/2026)
- Puntos: 3 exacto / 1 a un puesto, 5 el último, 2 por categoría; empate en una categoría: puntúa quien eligió a cualquiera de los empatados. Máximo 41. Un jugador sin datos (sin partidas) queda fuera de esa categoría. (09/12/2026)
- Línea `PICKEM:v2:<base64url del JSON {v, n, r, l, c, f, t}>:FIN`: `c` nombres por categoría en el orden de `pickem.json`, `f` frase de beef opcional (≤ 80 caracteres, el importador la recorta). Las v1 se siguen importando con `"version": 1` y sin categorías: les cuenta el orden y el último, y la web dice «Apuesta antigua… vuelve a votar». Una v2 posterior del mismo nombre la sustituye. `picks.json` pasa a `schema` 2 con `categories`. (`scripts/import_picks.py`, 09/12/2026)
- «Lo que dice el grupo»: con 2 o más apuestas cargadas, puesto medio de cada jugador y lo más votado para último y cada categoría («2 de 6»); sale en «Apuestas recibidas» y en el destape. (09/12/2026)
- Ya habían votado con v1 en el grupo el 09/12: Teno, Ausini, Hector, Minipa (Sergi) y «Guillell del 98» (Guille); el usuario aprobó pedirles que revoten. (grupo de WhatsApp, 09/12/2026)
- Prueba: texto copiado de la web v2 (Chrome headless) → `import_picks.py --before-close` → bet v2 con 9 categorías y la frase con tildes intacta; destape `?demo&pickem=cerrado` con categorías, empates y una apuesta v1; 0 errores de consola a 390 y 1280 px. (09/12/2026)
