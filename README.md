# SoloQ Challenge

Web para seguir nuestro reto de soloQ en League of Legends: clasificación, LP subidos desde el inicio, evolución del rango, premios, últimas partidas y una ficha por jugador. Gana quien esté más alto cuando acabe el reto.

Los datos salen de la API de Riot cada 20 minutos con una GitHub Action, y la web se publica gratis en GitHub Pages. No hace falta tener ningún PC encendido.

**Web:** https://pablotenorio6.github.io/soloq-challenge/ · **Demo con datos inventados:** https://pablotenorio6.github.io/soloq-challenge/?demo

```
config.json             quién juega y las fechas del reto
scripts/update.py       consulta la API de Riot y escribe docs/data/state.json
scripts/demo_data.py    genera docs/data/demo.json (datos inventados para la demo)
docs/                   la web (HTML, CSS y JS sin dependencias)
.github/workflows/      la Action que actualiza y publica cada 20 minutos
```

## Puesta en marcha

1. **Crea un repositorio público en GitHub** y sube esta carpeta. Tiene que ser público: GitHub Pages es gratis en repos públicos y ahí los minutos de Actions no tienen límite.

   ```powershell
   git init -b main
   git add .
   git commit -m "SoloQ Challenge"
   git remote add origin https://github.com/TU_USUARIO/TU_REPO.git
   git push -u origin main
   ```

2. **Consigue una API key de Riot** en [developer.riotgames.com](https://developer.riotgames.com) (entras con tu cuenta de Riot).
   - La *Development API Key* sale al momento pero **caduca cada 24 horas**. Sirve para probar.
   - Para todo el reto, pide una *Personal API Key*: **Register Product → Personal API Key**. Es gratis y Riot la revisa en unos días. Describe el proyecto tal cual: una web privada para seguir un reto de soloQ entre amigos.

3. **Guarda la clave como secreto del repo:** Settings → Secrets and variables → Actions → *New repository secret*. Nombre `RIOT_API_KEY`, valor la clave. La clave nunca se escribe en ningún archivo.

4. **Activa Pages:** Settings → Pages → Build and deployment → Source: **GitHub Actions**.

5. **Crea el entorno `espera`:** Settings → Environments → *New environment*, nombre `espera`, marca **Wait timer** y pon `20` minutos. Es el despertador de las actualizaciones (abajo se explica).

6. **Rellena `config.json`** con los jugadores y las fechas, haz commit y push. La web queda en `https://TU_USUARIO.github.io/TU_REPO/`.

7. **Arranca la cadena de actualizaciones:** pestaña **Actions → Actualizar reto → Run workflow**.

### Cómo se actualiza sola

La programación de GitHub (cron) se retrasa o se salta muchas veces, sobre todo en repos nuevos, así que no se depende de ella. Cada ejecución lanzada a mano o por el cron acaba con un job `next` que usa el entorno `espera`: GitHub lo deja esperando 20 minutos (sin gastar máquina) y después ese job vuelve a lanzar el workflow. Así se encadenan solas. Si hay dos cadenas a la vez, solo sigue la más nueva.

Los push también actualizan la web, pero no abren cadena. Para forzar una actualización, o rearrancar la cadena si alguna vez se corta, usa **Actions → Actualizar reto → Run workflow**.

## config.json

```json
{
  "name": "SoloQ Challenge",
  "server": "EUW",
  "start": "2026-12-08T00:00:00+01:00",
  "end": "2027-01-31T23:59:59+01:00",
  "players": [
    { "name": "Yo", "riotId": "MiNick#EUW" },
    { "name": "Colega", "riotId": "SuNick#1234", "startRank": "Oro IV 20" }
  ]
}
```

| Campo | Qué es |
|---|---|
| `name` | Título de la web. |
| `server` | `EUW`, `EUNE`, `NA`, `LAN`, `LAS`, `BR`, `OCE`, `KR`, `JP`, `TR` o `RU`. |
| `start`, `end` | Inicio y fecha límite, con zona horaria (`+01:00` es la hora peninsular en invierno). |
| `players[].name` | Nombre que se ve en la web. |
| `players[].riotId` | Riot ID completo, con el `#TAG`. |
| `players[].startRank` | Opcional. Rango de salida para calcular los LP subidos, p. ej. `"Oro IV 20"`, `"Platino 2 55"` o `"Master 120"`. Si no se pone, se usa la primera lectura antes del inicio del reto. |

## Reglas que aplica la web

- Solo cuentan las partidas de **SoloQ** (cola 420) que acaban entre `start` y `end`. Los remakes se listan pero no cuentan para las estadísticas.
- La clasificación ordena por rango actual. Para comparar, cada división vale 100 puntos y cada liga 400 (Hierro IV 0 LP = 0; Master+ = 2800 + LP).
- **LP vs inicio:** es exacto si hay una lectura del rango anterior al inicio del reto o un `startRank` en `config.json`. Si no (por ejemplo, si el reto empezó antes de montar la web), se estima: Riot no da los LP de cada partida, así que se parte de la primera lectura y se deshacen las partidas jugadas antes con los LP medios que gana y pierde cada jugador. Esos LP medios se miden solos entre lecturas consecutivas (24/22 por defecto hasta tener datos). En la web, lo estimado lleva ≈ y en la gráfica sale con línea discontinua.
- Pasada la fecha límite, el rango se congela con la última lectura anterior. Como se lee cada 20 minutos, una partida que termine justo antes del final puede no entrar.
- Si Riot empieza la temporada nueva antes de `end`, el rango de cada jugador se congela solo con la última lectura de la temporada vieja y las partidas de la nueva no cuentan. Se detecta porque las victorias + derrotas bajan, o porque el jugador pasa a "sin clasificar" en los 3 últimos días.
- Los premios (más partidas, mejor winrate y KDA con un mínimo de 5 partidas, rachas, más kills o muertes en una partida, multikills…) se recalculan con cada partida.

## Si algo falla

- **La key caduca o es incorrecta:** la web muestra un aviso, los datos anteriores se conservan y la Action falla una vez (GitHub te avisa por correo). Cambia el secreto `RIOT_API_KEY` y lanza el workflow a mano.
- **Un Riot ID no existe:** sale un aviso con el nombre del jugador. Corrige `config.json`.
- **La web deja de actualizarse:** si la cadena se corta (por ejemplo, por una caída de GitHub), la última ejecución sale en rojo y GitHub te avisa por correo. Lánzala otra vez con **Run workflow**.

## Probar en local

Necesitas Python 3.10 o superior; no hay dependencias que instalar.

```powershell
$env:RIOT_API_KEY = "RGAPI-tu-clave"
python scripts/update.py
python -m http.server 8000 --directory docs
```

Abre http://localhost:8000. Con http://localhost:8000/?demo ves la web con datos inventados.

---

Este proyecto no está respaldado por Riot Games ni refleja las opiniones de Riot Games o de nadie implicado oficialmente en la producción o gestión de League of Legends. League of Legends y Riot Games son marcas comerciales o registradas de Riot Games, Inc.
