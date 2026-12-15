# Sistema visual — colores de sistema de Apple

Dirección elegida el 23 de septiembre de 2026: la aplicación se ve y se comporta como
una app de macOS. Reemplaza a «Quincena» (yeso, jamaica y Asap, del 15 de agosto).
Este archivo manda sobre cualquier decisión visual nueva.

## De dónde sale

Las apps de Apple que se usan todos los días —Ajustes, Cartera, Recordatorios— y la
versión web que Apple hace de sí misma en iCloud. Superficies agrupadas, un solo
acento azul para lo que se toca, tipografía que cambia de forma con el tamaño, y el
color reservado para lo que significa algo.

Las charlas de diseño de Apple en que se apoya: *Designing Fluid Interfaces*
(2018), *The Details of UI Typography* (2020) y *Principles of Great Design*.

## Firma

**La barra lateral de Ajustes** (`App.tsx`): cada sección con su símbolo blanco en un
cuadro de color. Es lo primero que dice «esto es una app de Apple», y ayuda a
encontrar sin leer: tras unos días se busca «el rosa», no «Cajas de ahorro».

**El ritmo quincenal** (`componentes/comunes/RitmoQuincenal.tsx`) sigue siendo el
indicador de tiempo: el mes partido en dos tiempos, porque el sueldo cae el 15 y el
último día. Si una vista necesita sentido de tiempo, se usa este antes de inventar
otro.

**La marca** (`componentes/comunes/MarcaAplicacion.tsx`) es esa misma idea reducida a
un símbolo: un anillo partido en dos arcos, las dos quincenas. Va en `acento-relleno`
(`#0071e3`), igual en claro y en oscuro, porque la marca no cambia con el tema.
- Suelta, junto al nombre, en la barra lateral.
- Blanca en un cuadro azul (el icono de la aplicación) en las pantallas de sesión,
  el `apple-touch-icon` y los iconos de Android.
- Sola en azul en el favicon (`public/favicon.svg`, `.ico` y PNG).
Ni signos de pesos, ni carteras, ni gráficas que suben: son el cliché del rubro.

## Color

Todo sale de `@theme` en `src/estilos.css`, con su redefinición para modo oscuro en
`:root[data-esquema="oscuro"]`. **Ningún hexadecimal suelto en el JSX**, salvo las
paletas fijas de `utilidades/colores.ts`.

### Apariencia

Ajustes → Apariencia ofrece **Automático** (sigue a Windows, en vivo), **Claro** y
**Oscuro**, como en macOS. La preferencia se guarda en el navegador y no en la base:
hay que leerla antes del primer cuadro, cuando todavía no hay servidor al que
preguntar.

- `index.html` trae un script en línea, antes de la hoja de estilos, que resuelve el
  esquema y pone `data-esquema` en `<html>`. Sin él, cada apertura mostraría un
  instante el tema equivocado.
- `utilidades/apariencia.ts` lo mantiene después: guarda la elección, sigue a
  Windows mientras sea automática y ajusta la barra del navegador.
- El CSS **no** pregunta por `prefers-color-scheme`: mira el atributo ya resuelto.
  Con la consulta de medios haría falta un segundo bloque idéntico para el oscuro
  forzado. Si algo nuevo necesita saber el modo, que lea `data-esquema`.
- Un cambio de tema funde los colores 250 ms (`.tema-en-transicion`) en vez de
  saltar de brillo toda la pantalla.
- Una prueba ejecuta el script real de `index.html` y lo compara con el módulo en
  las seis combinaciones de preferencia y modo de Windows.

| Rol | Token | Claro | Oscuro |
|---|---|---|---|
| Fondo de la ventana | `fondo` | `#f2f2f7` | `#000000` |
| Tarjeta | `superficie` | `#ffffff` | `#1c1c1e` |
| Lo que flota (modales) | `elevada` | `#ffffff` | `#2c2c2e` |
| Relleno de campo y botón | `control` | gris 12 % | gris 18 % |
| Relleno al pasar / elegido | `control-intenso` | gris 20 % | gris 30 % |
| Segmento elegido | `segmento` | `#ffffff` | `#76767b` |
| Borde / separador | `borde`, `borde-suave` | 18 % / 10 % | 50 % / 30 % |
| Texto | `texto` | `#1d1d1f` | `#f5f5f7` |
| Texto secundario | `suave`, `tenue` | `#6a6a6f` | `#a3a3a8` |
| Acento como texto | `acento` | `#0066cc` | `#5aa9ff` |
| Acento de botón relleno | `acento-relleno` | `#0071e3` | `#0071e3` |
| Positivo | `positivo` | `#1e7b34` | `#30d158` |
| Negativo | `negativo` | `#d70015` | `#ff7b73` |
| Atención | `atencion` | `#b25000` | `#ff9f0a` |
| Velo de un modal | `velo` | negro 28 % | negro 50 % |

Cada color semántico tiene su tinte `-suave`, **opaco** y calculado sobre la
superficie: así el contraste del texto encima es el medido y no depende de qué haya
detrás.

Reglas:

- Un solo acento. El color comunica estado o identidad; no decora. Por eso en una
  tabla de entradas y salidas las cifras van en el color del texto, y solo se
  colorea el resultado que cambia de signo.
- **Todo texto cumple 4.5:1 en los dos modos**, incluido el caso más apretado: texto
  de color sobre una caja gris dentro de un modal oscuro. Por eso varios valores no
  son los de Apple: su `#007AFF` da 4.0 sobre blanco, su verde `#248A3D` da 4.4, y
  su gris secundario al 60 % da 3.5. Medido el 26/09/2026 recorriendo las 13
  pantallas en las cuatro combinaciones de preferencia y modo de Windows: 1,974
  textos, cero fallas en cada una.
- **Un color del usuario nunca pinta texto.** Va en el punto, el borde, la franja o
  el tinte; el texto va en `texto`. Con la paleta de Apple, 9 de 10 colores como
  texto sobre su propio tinte quedan por debajo de 4.5:1 —el amarillo en 1.4—. Lo
  rompía `SelectorEtiquetas` y lo defiende su prueba.
- Un botón relleno usa `acento-relleno`, nunca `acento`: en oscuro el azul de
  texto es claro y el blanco encima ya no se lee.
- `bg-fondo` es solo el fondo de la ventana. Una caja dentro de una tarjeta o de un
  modal lleva `bg-control`: en oscuro, `fondo` es negro y abría un agujero.
- Las alertas se distinguen por color **y** por texto, siempre.

## Paletas fijas

`src/utilidades/colores.ts`:

- `COLORES_ETIQUETA` (10) y `COLORES_TARJETA` (6): colores de sistema de Apple
  **sin** verde, rojo ni naranja, que ya significan positivo, negativo y atención.
  Nombre en español para el lector de pantalla. Se conservan los nombres de la
  paleta anterior por si una base vieja —la copia de otra máquina, un respaldo
  restaurado— trae colores de entonces.

  Los datos existentes se pasaron a esta paleta el 26/09/2026 (respaldo previo:
  `finanzas_20260926_100815_antes_de_paleta_apple.db`). Las etiquetas del catálogo
  inicial tomaron el color que el catálogo nuevo le da a su nombre; las tarjetas y
  cajas, el tono más cercano de la paleta de tarjetas.
- `COLOR_SECCION`: el fondo del icono de cada sección de la barra lateral.

El catálogo inicial del backend (`servicio_configuracion.ETIQUETAS_INICIALES`) y los
colores por omisión de los modelos usan la misma paleta.

## Profundidad

- Tarjetas **sin borde**: se separan del fondo por el tono. `shadow-tarjeta` es un
  filo de medio píxel más que una sombra.
- Lo que va **dentro** de una tarjeta —una tarjeta-botón en una lista, una caja de
  resumen— lleva `bg-control`, sin borde. Con borde transparente quedaría blanco
  sobre blanco.
- Lo que flota lleva `shadow-flotante` y, en oscuro, se aclara (`elevada`): sobre
  negro la sombra no se ve y la elevación se dice con luz.
- Sin rayas bajo los títulos de tarjeta ni de modal: los separa el espacio.
- Materiales traslúcidos (`material-flotante`) solo donde el contenido pasa por
  debajo: la barra compacta y el encabezado fijo de una tabla con desplazamiento.

## Forma y espacio

- Radios: 8 px controles (`rounded-lg`), 12 px tarjetas (`rounded-xl`), 14 px
  modales (`rounded-2xl`), pastillas y segmentos redondeados completos.
- Base de espaciado: 4 px.

## Tipografía

**Inter**, empaquetada vía `@fontsource-variable/inter` con el eje de **tamaño
óptico** (`opsz.css`): es la alternativa libre más cercana a SF Pro, que no puede
redistribuirse fuera de equipos Apple, y el eje óptico es lo que la hace verse
distinta a 12 y a 30 px como SF. Cero peticiones fuera del origen.

El **interletraje depende del tamaño** y va en el tema
(`--text-sm--letter-spacing`, etc.), con las métricas dinámicas de Inter: 0 a 12 px,
−0.006 em a 14, hasta −0.021 em a 30. Alcanza a todo el texto por su clase de
tamaño; `.cifra` solo pone los numerales tabulares.

Títulos de página: `text-3xl font-bold leading-tight`. Títulos de tarjeta:
`text-base font-semibold`. Títulos de modal: `text-lg font-semibold`.

## Controles

- **Botón** (`Boton`): `principal` relleno azul, uno por pantalla o diálogo;
  `secundario` relleno gris sin borde; `peligro` rojo sobre tinte rojo; `discreto`
  solo texto; `borrar` texto rojo sin relleno, para el «Eliminar» de cada renglón de
  una lista —repetido con relleno, lo destructivo se volvía lo más llamativo—.
- **Control segmentado** (`ControlSegmentado`): elegir una de dos a cuatro opciones
  cortas. Más, o textos largos, piden un `<select>`. En un formulario va
  `extendido`. Dentro de `Campo` hay que pasar `agrupa`: un `<label>` reenvía el
  clic de su texto al primer control, y con un grupo dentro elegía siempre la
  primera opción.
- **Interruptor** (`Interruptor`): un ajuste que surte efecto al instante, sin
  «Guardar» después. Encendido en el acento, como en macOS.
- **Lo destructivo en un pie de acciones** va a la izquierda y aparte (`mr-auto`),
  como en las hojas de macOS.
- **Un solo `principal` a la vista.** Un estado vacío no repite con otro botón azul
  la acción que ya está en la cabecera; solo ofrece lo que la cabecera no tiene
  (como «Copiar los del mes anterior» en Presupuestos). Y una acción que se repite
  en cada tarjeta de una lista va en `secundario`.
- Las casillas nativas que quedan —dentro de formularios con «Guardar»— toman el
  acento vía `accent-color` en `:root`.
- **Todo lo que se pulsa mide al menos 24 px de alto** (WCAG 2.2, 2.5.8). Los
  enlaces sueltos lo traen en `CLASES_ENLACE_ACCION`; el interruptor mide 40 × 24.
  Solo quedan exentos los enlaces dentro de una oración.
- **Algo con aspecto de botón que navega** es un `<Link>` con `clasesBoton()`, nunca
  un `<Boton>` dentro de un `<Link>`: es HTML inválido y cuesta dos paradas de Tab.
- **«Guardar» deshabilitado dice por qué**: cada `Campo` obligatorio recibe
  `error` (`avisoTexto`, `avisoMonto`, `avisoDia` o un texto de `AVISOS`). El aviso
  aparece al salir del campo, no mientras se escribe.
- **Cerrar con cambios pregunta.** `Modal` detecta lo escrito o elegido y, con
  Escape o la ✕, pregunta «¿Descartar los cambios?». «Cancelar» no pregunta.
- **Un guardado se confirma solo si no se ve** (`AvisoGuardado` + `useTemporal`):
  un gasto que cae fuera de los filtros, unos umbrales que no cambian nada a la
  vista. Si el renglón nuevo aparece en la lista, esa es la confirmación.
- **Una tabla se ordena desde sus encabezados** (`ordenable` en la columna de
  `Tabla`, con `ordenablePor` de `utilidades/orden.ts`), en el servidor si la
  tabla pagina. Gastos e Ingresos lo hacen igual y dicen igual su «Total», que
  es de todo el filtro y no de la página.
- **Una vista que depende del mes lleva `SelectorDeMes`** («‹ septiembre de
  2026 ›», con «Este mes» para volver). Nunca una frase «Estás viendo…» sin
  control ni botones «Anterior / Siguiente» propios.
- **Los filtros poco usados se pliegan** tras «Más filtros», que dice cuántos
  hay activos. A la vista, lo que se usa casi siempre.
- **Una ficha que lleva a otra pantalla no es un `<a>` gigante**: el título es
  encabezado y único enlace, con su área estirada a la ficha (`after:inset-0`) y
  el anillo de foco en la ficha (`has-[a:focus-visible]`).
- **Cada «Editar», «Eliminar» o «Pagar» de un renglón dice de cuál es** en su
  `aria-label`, empezando por la palabra visible.
- **Una acción destructiva que no se usa a diario vive dentro de «Editar»**, en el
  pie de la hoja, no junto a las acciones del día (Cajas de ahorro).

## Enlaces

- Un enlace **suelto** («Ver todos», «Administrar»): `CLASES_ENLACE_ACCION` más
  `<Chevron />`. Acento, sin subrayado, con «›».
- Un renglón que **lleva a otra sección**: gris con `<Chevron />`.
- Un renglón que **se despliega**: `<Chevron />` que gira 90° al abrirse. Para un
  bloque suelto, `Desplegable`, que es un `<details>` sin el triángulo del
  navegador.
- Un enlace **dentro de una oración**: subrayado, siempre. Ahí es lo único que
  marca dónde empieza y acaba sin depender del color.
- Un renglón de alerta —un pago vencido, una tarjeta— **lleva adonde se atiende**:
  una alerta que no lleva a ningún lado obliga a buscar a mano dónde se resuelve.

## Textos

- **Plurales de verdad** con `plural()` de `utilidades/texto.ts`: nunca
  «día(s)». Lo mismo en los mensajes de error del servidor.
- **Tasas en porcentaje** al escribir y al leer (`utilidades/tasas.ts`); se
  guardan en puntos base. Nadie piensa en puntos base.
- **Una cifra dice qué cuenta**: «3 de 18 mensualidades pagadas», no «3 de 18».
  «Te pasaste $X» o «Te quedan $X», no dos cifras para restar a ojo.
- **Una palabra por idea.** En Cajas de ahorro, «registrar» y «ganado»; no
  «confirmar», «cotejar», «abonado» y «rendido» para lo mismo.
- **Lo que parece ya capturado se señala** («Parece que ya lo capturaste») y se
  puede dar por registrado sin duplicarlo. El Simulador tampoco lo proyecta.
- **Una tarjeta dice qué pagar y para cuándo**: lo vencido aparte y en rojo, corte
  por corte, y luego «Paga $X antes del DD/MM» con el pago pendiente más cercano
  —no el del ciclo siguiente—. Nunca un titular de vencido que abarque también
  lo que aún no vence.
- **Lo vencido no está «por venir»**: en el Panel va en su propio grupo, antes de
  «Este mes».
- **Una cifra que no coincide con otra pantalla dice por qué** (el total de
  Gastos es por fecha de compra; el Panel, por mes en que sale el dinero).
- **Atajo de una tecla**: N abre un gasto nuevo. Se anuncia con
  `aria-keyshortcuts` y en el `title` del botón.

## Movimiento

Tokens en `estilos.css`: `--ease-entrada` y su inversa exacta `--ease-salida`,
presión de 120 ms, aparición de 260 ms. Todo lo pulsable acusa recibo al apoyar el
dedo (`pulsable`, `pulsable-suave` para tarjetas enteras, `pulsable-texto` para un
enlace en línea, donde `transform` no aplica). Con movimiento reducido se conservan
los fundidos y se quitan desplazamientos y escalados; las gráficas lo consultan en
`utilidades/movimiento.ts` porque Recharts no obedece a CSS.

El indicador de carga espera `RETRASO_CARGA` (300 ms) antes de verse: con el
servidor en el mismo equipo casi todo responde antes, y mostrarlo de inmediato era
un parpadeo en cada pantalla.

## Ninguna consulta falla en silencio

Dos componentes, según lo que la consulta llene. La regla detrás de los dos es la
misma: **un fallo nunca puede verse igual que un «no hay nada»**.

**`EstadoConsulta`** para la consulta que da contenido a la pantalla o al panel.
Sustituye el contenido por el estado de carga, el de error o el vacío.

**`AvisoDeApoyo`** para las consultas que solo llenan un desplegable, un selector o
una vista previa. Ocupa una línea bajo el campo y distingue «no tienes ninguna» de
«no se pudo consultar».

## Toda gráfica lleva alternativa textual

Cada gráfica va acompañada de una leyenda visible (como `GraficaReparto`) o de una tabla
oculta (como `GraficaCompromisos` y `GraficaEvolucion`). El `caption` lleva la
conclusión, no el encabezado.

Si la tabla oculta tiene botones, se destapa mientras uno de ellos tiene el foco
(`sr-only focus-within:not-sr-only`): un foco invisible deja al teclado a ciegas.

La tabla oculta va **dentro de un `<div className="sr-only">`**, no con la clase
puesta en la tabla: una tabla no respeta un ancho menor que su contenido, medía
cientos de píxeles y ensanchaba la página en una ventana angosta. Por la misma razón
el envoltorio de `Tabla` es `relative`: sin él, un `sr-only` de dentro se escapaba
del contenedor con desplazamiento.

El globo de una gráfica fija su fondo y su texto con los tokens: Recharts lo pinta
blanco por omisión, y en oscuro quedaba texto claro sobre blanco.

## Al agregar una pantalla

1. Usa `Panel`, `Tabla`, `EstadoConsulta`, `Insignia`, `BarraProgreso`,
   `ControlSegmentado` e `Interruptor` antes de escribir marcado nuevo.
2. Ninguna consulta falla en silencio: `EstadoConsulta` si da el contenido,
   `AvisoDeApoyo` si solo llena un campo.
3. Toda acción irreversible describe **qué** se va a eliminar en su confirmación.
4. Los estados vacíos explican qué hacer, con el símbolo de su sección (lo pone
   `EstadoVacio` solo; `seccion` si habla de otra).
5. Toda alerta se distingue por color **y** por texto.
6. Toda gráfica lleva su alternativa textual.
7. El umbral que decide un color lo calcula el servidor con la configuración del
   usuario.
8. Revisa la pantalla en claro **y** en oscuro, y mide el contraste en los dos.
9. Registra la ruta en `utilidades/secciones.ts`: de ahí salen el menú, el título
   de la pestaña y el símbolo de los estados vacíos. El foco pasa solo al `h1` de
   `EncabezadoPagina` al llegar.
