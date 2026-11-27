# Cuadrante de turnos

Aplicación web (HTML + JavaScript, sin servidor ni dependencias) que genera automáticamente el cuadrante de un mes completo cumpliendo las reglas de la empresa. Los datos se guardan en el propio navegador y se pueden exportar/importar en JSON.

## Cómo usarla

1. **Trabajadores**: da de alta a la plantilla (turno fijo o rotativo, noches, libranza, vacaciones al año…). Al abrir por primera vez hay datos de ejemplo; puedes borrarlos en *Reglas y ajustes → Borrar todo*.
2. **Vacaciones y bajas**: registra los periodos. El sistema lleva la cuenta de los días restantes de cada persona por año.
3. **Reglas y ajustes**: personal mínimo por turno, descanso mínimo entre jornadas, forma de contar vacaciones y arranque de la rotación.
4. **Cuadrante**: elige el mes y pulsa **Generar mes**. Puedes corregir casillas a mano (se revalida al momento), exportar a CSV (Excel) o imprimir.

Los meses se encadenan: al generar noviembre y luego diciembre, la rotación continúa donde se quedó. Volver a generar un mes borra los posteriores.

## Reglas implementadas

| Regla | Cómo se aplica |
|---|---|
| Máximo 8 h por trabajador | Cada turno son 8 h (el partido: 4 h + 4 h). |
| Personas de 4 h | Dos trabajadores de 4 h emparejados son **una unidad**: reciben el mismo turno, como una sola persona. Si falta uno, la unidad sigue disponible (el otro cubre). |
| Turnos | Mañana 7–15, tarde 15–23, noche 23–7. Partido 10–14 y 17:30–21:30. |
| Turno partido | Solo se usa cuando hay alguien de vacaciones o de baja **y** falta personal. Lo hace una persona que rota y puede hacerlo (se reparte por equidad y se prefiere que sea la misma durante la semana). No lo hacen los de turno fijo ni los de noches. |
| Turnos fijos / rotativos | Los fijos mantienen su turno; los rotativos alternan mañana y tarde por semana. El cambio de tarde a mañana se hace tras un día libre. |
| Noches L-V | Una persona (rol «noches de lunes a viernes») las hace siempre y libra todos los fines de semana. |
| Noches de fin de semana | Bloques de 3 semanas seguidas con la misma persona, rotando entre quienes están marcados. |
| Noches de todos los fines de semana | Rol «noches de TODOS los fines de semana»: esa persona hace sábado y domingo cada semana salvo el fin de semana que le toca librar (entra en el reparto equitativo); ese fin de semana lo cubre otra persona que pueda hacer noches. Con libranza en días fijos (lunes y viernes) se respeta salvo en semana de fin de semana libre. Si existe, sustituye al reparto por bloques de 3 semanas. |
| Quien no hace noches | Marcado como «No hace noches»: nunca las hace, ni en sustituciones. |
| Dos días libres por semana | Todos libran 2 días. |
| Fin de semana libre | Cada fin de semana libra una persona (reparto equitativo) y se le añaden el lunes y el martes siguientes (4 días seguidos); la semana siguiente a esa vuelve a su patrón. |
| Libranzas correlativas | Por defecto M-X → X-J → J-V → M-X… cada semana (el lunes se reserva para quien viene de fin de semana libre, de una noche o tiene lunes fijo; se puede cambiar a L-M → M-X → X-J → J-V en *Reglas y ajustes*). Si con la plantilla disponible no cuadra la cobertura (p. ej. exactamente 2 de mañana y 2 de tarde cada día), el sistema prioriza la cobertura: primero desplaza la libranza de alguien y, si no basta, le pone dos días no seguidos, siempre con aviso. Se puede desactivar en *Reglas y ajustes*. |
| Condiciones personales | Libranza en **días fijos** (p. ej. lunes y viernes) y, opcionalmente, otros días si esa semana hace turno partido. |
| Vacaciones | Contador por trabajador y año (días naturales o laborables). Las bajas no descuentan vacaciones. |
| Descanso entre jornadas | Mínimo configurable (12 h por defecto, el mínimo legal): impide, por ejemplo, tarde → mañana sin día libre. Con plantillas muy justas puede hacer falta bajarlo a 8 h (p. ej. entrar de tarde el lunes tras la noche del domingo). |
| Turno fijo + noches de fin de semana | Se pueden combinar: p. ej. alguien que siempre hace tardes y además las noches de todos los fines de semana salvo cuando le toca librar; ese fin de semana las cubren por turnos quienes estén marcados como «Cubre noches de fin de semana». |

### Cuándo avisa el sistema

El panel **Avisos** muestra cualquier incumplimiento: falta de cobertura, descansos menores al mínimo o semanas con menos de 2 libres. Si para cubrir un turno hace falta desplazar la libranza correlativa de alguien, lo indica explícitamente.

## Ejemplo cargable

`ejemplos/plantilla-manu-ortega.json` contiene una plantilla de 7 personas (noches L-V, un turno fijo de tardes con noches de fin de semana, etc.). Cárgala en *Reglas y ajustes → Cargar copia*.

## Desarrollo

```bash
npm test        # pruebas del motor (Node 18+)
npm start       # servidor local en http://localhost:8080
```

El motor está en `js/scheduler.js` (sin dependencias, funciona en navegador y en Node); la interfaz en `js/app.js`.

## Publicar en GitHub Pages

1. Crea un repositorio en GitHub y sube el código:
   ```bash
   git remote add origin https://github.com/TU_USUARIO/cuadrante-turnos.git
   git push -u origin main
   ```
2. En el repositorio: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. Cada `git push` a `main` ejecuta las pruebas y despliega la web en `https://TU_USUARIO.github.io/cuadrante-turnos/`.

> Los datos se guardan en el navegador de cada usuario (no en GitHub). Para compartir el mismo cuadrante entre equipos usa *Descargar copia / Cargar copia*.
