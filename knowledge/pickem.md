# Pickem (apuestas del reto)

## Diseño y por qué

- Única pieza con servicio externo: un proyecto gratuito de Supabase, solo mientras está abierta la votación. Al cierre se vuelca a `docs/data/picks.json` y la web deja de llamarlo. (decisión del usuario, 08/12/2026)
- Cierre: domingo 13/12/2026 23:59 hora de España = `2026-12-13T23:59:59+01:00` (el usuario lo movió del viernes 11/12 el 08/12/2026). Vive en `public.pickem_closes_at()` (lo compara el servidor con su reloj) y, para la web, en `docs/data/pickem.json` → `closesAt`. (brief u2, 08/12/2026)
- La web solo lleva la URL del proyecto y la clave pública (anon o publishable). Las tablas tienen RLS sin políticas y sin privilegios para `anon`/`authenticated`: todo pasa por 4 funciones `security definer` con `search_path = ''`: `pickem_status`, `pickem_submit`, `pickem_mine`, `pickem_reveal`. (`supabase/schema.sql`, 08/12/2026)
- Los códigos no se guardan: solo `sha256(sal || código normalizado)` con sal aleatoria por votante. Se usa `sha256()` nativo de Postgres (11+), sin `pgcrypto`. Códigos de 8 caracteres de un alfabeto de 31 sin 0/O/1/I/L (~40 bits): adivinar uno a través de la API no es viable. (`scripts/pickem_codes.py`, 08/12/2026)
- Normalización igual en SQL y Python: mayúsculas y solo letras y dígitos ASCII, así `abcd 2345` = `ABCD-2345`. (tests y prueba en Postgres 18 local, 08/12/2026)
- `pickem_mine(código)` devuelve solo la apuesta de ese votante, para que pueda revisarla o cambiarla; no da acceso a las demás. Hasta el cierre `pickem_status` da solo etiqueta y fecha de quien ha votado. `pickem_reveal` lanza `pickem_not_closed` antes del cierre. (`supabase/schema.sql`, 08/12/2026)
- Votantes: 12 etiquetas, los 6 jugadores por nombre (Teno, Pini, Hector, Ausini, Miguelo, Tostini) e «Invitado 1..6». Jugadores en las apuestas por `key` (Riot ID en minúsculas), como el resto de la web. (decisión del usuario y `CLAUDE.md`, 08/12/2026)
- Duelos (decididos en u2, cambiables en el `insert` de `pickem_duels` antes de abrir): Teno vs Pini en LP ganados, Hector vs Ausini en partidas jugadas, Miguelo vs Tostini en KDA. Métrica distinta del rango para que no repitan lo que ya dice el orden. (u2, 08/12/2026)
- Puntos: 3 por puesto exacto y 1 a un puesto; 5 por acertar el último; 2 por duelo (empate: nadie). Máximo 29. Desempate: más exactos, luego quien votó antes. Durante el reto se calculan con la clasificación del momento (`store.view.order`; el «último» es `lastPlace`, el último con rango). (`docs/js/pickem.js`, 08/12/2026)
- Errores de la RPC por PostgREST: `raise exception` con `P0001` → HTTP 400 con `{"message": "invalid_code"}` etc.; la web los traduce. SIN VERIFICAR contra un proyecto real (probado con Postgres local y una respuesta simulada). (08/12/2026)
- Cabeceras: `apikey: <clave>` siempre; `Authorization: Bearer` solo si la clave es un JWT (`eyJ…`, anon antigua). Las claves nuevas `sb_publishable_…` no son JWT. SIN VERIFICAR contra un proyecto real. (08/12/2026)

## Estados de la página `#/pickem`

1. `pickem.json` con `url`/`anonKey` vacíos → «La votación abre en breve» (sin llamadas a Supabase ni 404).
2. Configurado y antes del cierre → formulario (orden con botones subir/bajar, último, duelos, código), quién ha votado, cuenta atrás.
3. Tras el cierre → si existe `picks.json`, solo ese archivo; si no, `pickem_reveal`. Clasificación del pickem y tarjeta de cada apuesta con puntos en vivo.
- `?demo` usa `docs/data/demo-picks.json`; `?demo&pickem=cerrado` simula el cierre.

## Prueba hecha (08/12/2026)

- `schema.sql` aplicado dos veces seguidas en un Postgres 18 local de usar y tirar (puerto 54329) con roles `anon` y `authenticated` y los privilegios por defecto de Supabase: como `anon`, lectura e inserción directas en las tablas y llamadas a las funciones internas → `permission denied`; código malo → `invalid_code`; orden, último o duelos malos → su error; voto válido (código en minúsculas y sin guion) → guardado y reemplazado; tras mover el cierre al pasado → `pickem_closed` al votar y `pickem_reveal` devuelve todo. Reaplicar el esquema restaura el cierre y conserva las apuestas.

## Parte B (pendiente del OK del usuario)

1. Crear el proyecto en la organización `bwenger` (la otra cuenta tiene sus 2 gratuitos ocupados), región `eu-central-1`. Token de gestión en Bitwarden (`env/SUPABASE_ACCESS_TOKEN`).
2. Aplicar `supabase/schema.sql` (SQL editor o API de gestión) y comprobar que `pickem_status` responde con la clave pública.
3. `python scripts/pickem_codes.py --codes <fuera del repo>/codes.txt --sql <fuera del repo>/voters.sql` y ejecutar `voters.sql` en el proyecto.
4. Guardar los 12 códigos en Bitwarden y borrar los dos archivos locales.
5. Rellenar `docs/data/pickem.json` con `url` y `anonKey` (clave pública) y probar un voto y un `pickem_mine` en la web.
6. Tras el cierre: `python scripts/export_picks.py --url … --key …` → `docs/data/picks.json`, commit.
