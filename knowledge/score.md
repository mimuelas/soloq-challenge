# Nota de partida (0-10), MVP y ACE

Es nuestra, no la de op.gg. La calcula `scripts/soloq/score.py` (versión `SCORE_VERSION` 1) con lo guardado de cada partida y su timeline; la misma partida siempre da la misma nota. Este texto es el que puede enseñar la web (u7) para explicarla.

## Cómo se calcula, en llano

1. **Te comparamos con los otros nueve de la partida**, estadística por estadística. En cada una cuenta a cuántos de los otros nueve superas (un empate vale medio): si eres el mejor de los diez, 100 %; si eres el peor, 0 %; si estás en medio, 50 %.
2. **Cada rol mira lo que le importa.** Esos porcentajes se mezclan con los pesos de tu rol (tabla de abajo): al ADC le cuenta mucho el daño y el farmeo; al support, la visión y ayudar a los demás.
3. **Ganar cuenta, pero no lo es todo.** El 85 % de la nota es cómo jugaste y el 15 % si ganaste: una victoria suma 1,5 puntos. Así una gran partida perdida puede tener más nota que ir de pasajero en una ganada.

`nota = 10 × (0,85 × rendimiento + 0,15 × ganaste)`, redondeada a un decimal. Si todos empatan en todo, el que gana saca 5,8 y el que pierde 4,3; ser el mejor de los diez en todo y ganar da un 10.

- **MVP**: la nota más alta del equipo que gana. **ACE**: la más alta del que pierde. Si empatan, el de menor número de jugador en la partida.
- **Remakes** (partida de menos de 5 min o rendición temprana): sin nota, sin MVP ni ACE, y no cuentan en las estadísticas.
- Si falta un dato en esa partida (por ejemplo, la diferencia con tu rival de línea si no hay timeline), esa estadística no cuenta y las demás se reparten su peso.

## Las estadísticas

| Clave | Qué mide | De dónde sale |
|---|---|---|
| `kda` | (asesinatos + asistencias) / muertes (mínimo 1) | partida |
| `kp` | participación en kills: tus kills y asistencias entre los kills de tu equipo | partida |
| `damage` | daño a campeones | partida |
| `tank` | daño recibido + daño mitigado (aguantar en primera línea) | partida |
| `gold` | oro ganado | partida |
| `cs` | súbditos + monstruos | partida |
| `lane` | ventaja de oro sobre tu rival de línea al minuto 15 (al 10 si la partida no llega) | timeline |
| `objectives` | dragones, barones, heraldos, larvas y Atakhan en los que participas + torres + daño a torres (cada 2.000 cuenta como una) | timeline y partida |
| `vision` | puntuación de visión | partida |
| `utility` | media de dos: curas y escudos a aliados, y tiempo de control a enemigos | partida |

## Pesos por rol y por qué

| | kda | kp | damage | tank | gold | cs | lane | objectives | vision | utility |
|---|---|---|---|---|---|---|---|---|---|---|
| Top | 15 | 10 | 15 | 10 | 10 | 10 | 15 | 10 | 5 | – |
| Jungla | 15 | 20 | 10 | 5 | 10 | 5 | 5 | 20 | 10 | – |
| Mid | 15 | 15 | 20 | – | 10 | 10 | 15 | 5 | 5 | 5 |
| ADC | 15 | 10 | 25 | – | 10 | 15 | 15 | 5 | 5 | – |
| Support | 20 | 15 | 10 | 5 | – | – | 10 | 10 | 15 | 15 |

(en %; cada fila suma 100; sin rol conocido, todas pesan lo mismo)

- **Top**: isla de la grieta. Ganar la línea, aguantar y presionar torres pesan tanto como el daño.
- **Jungla**: su trabajo es estar en las peleas y en los objetivos (participación 20 % y objetivos 20 %); su «línea» contra el otro jungla cuenta poco.
- **Mid**: daño y ganar la línea; algo de control y apoyo (muchos magos de mid controlan).
- **ADC**: es el que más daño tiene que meter (25 %) y vive del farmeo; casi nada de visión.
- **Support**: no se le pide oro ni farmeo. Cuenta sobrevivir y que sus kills sean del equipo (KDA 20 %), visión y ayudar (curas, escudos, control). Visión y ayuda pesan 15 % cada una y no más porque, comparado con los nueve, el support casi siempre es el primero en visión: con más peso todos los supports sacaban notas más altas que el resto por serlo (lo medimos: con visión 25 % y ayuda 20 % el support sacaba 6,4 de media y los demás roles 5,2-5,5; con estos pesos, 5,7).

## Medido con las 65 partidas del reto (08/12/2026)

640 notas (64 partidas; la otra es un remake). Nota media 5,4 (de 0,1 a 9,7); ganadores 6,9 y perdedores 4,0 de media. Por rol: Top 5,2, Jungla 5,5, Mid 5,2, ADC 5,5, Support 5,7; el 0,1 es un jugador AFK sin rol (EUW1_8068975399). Comprobación a mano: las 10 notas y el MVP de EUW1_8070338803 recalculados con un script aparte, sin usar `score.py`, salen idénticos.

## Si se cambia

Cada pasada del recolector recalcula todas las partidas desde lo guardado y solo escribe los archivos que cambian, así que un peso nuevo llega solo en la siguiente pasada (o al momento con `python scripts/derive.py`), sin pedir nada a Riot. Al cambiar un peso o una estadística se sube `SCORE_VERSION` (y `DERIVED_VERSION` en `scripts/soloq/derive.py` si cambia el formato) para que la web sepa con qué fórmula se hizo cada nota.
