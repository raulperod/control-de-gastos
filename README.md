# Control de Gastos Personales

Aplicación web para llevar el control de finanzas personales: gastos con etiquetas,
ingresos, tarjetas de crédito con fechas de corte, compras a Meses Sin Intereses (MSI),
créditos, gastos fijos, presupuestos y metas de ahorro.

Está en línea y es para varias personas, cada una con sus finanzas separadas. Producción
vive en un dominio propio, que se fija en `frontend/.env.produccion.local` (git lo ignora)
y no aparece en el repositorio. Un Worker de Cloudflare sirve la interfaz y pasa
`/api/*` al backend (FastAPI), que corre en un contenedor de Cloudflare Containers;
Supabase aporta el inicio de sesión y la base de datos (Postgres, con RLS para que nadie
vea datos ajenos).

---

## Así se ve

Capturas con datos ficticios. Se regeneran con `npm run capturas` en `frontend`
(ver [docs/desarrollo-local.md](docs/desarrollo-local.md#9-capturas-de-la-interfaz)).

| Modo claro | Modo oscuro |
|---|---|
| ![Panel en modo claro: resumen del mes con ingresos, gastos y balance, dinero disponible por cuenta y qué pagar este mes](docs/capturas/panel-claro.png) | ![El mismo Panel en modo oscuro](docs/capturas/panel-oscuro.png) |
| ![Gastos: lista del mes con fecha, descripción, etiqueta, método de pago y monto](docs/capturas/gastos.png) | ![Detalle de una tarjeta: pago para no generar intereses, uso de la línea, cortes por pagar y movimientos del corte en curso](docs/capturas/detalle-de-tarjeta.png) |
| ![Meses sin intereses: saldo pendiente, compromiso mensual por venir y compras en curso con su avance](docs/capturas/meses-sin-intereses.png) | ![Presupuestos: avance del mes por etiqueta, con avisos de cerca del límite y excedido](docs/capturas/presupuestos.png) |
| ![Cuentas: dinero disponible, rendimientos por registrar y saldo de cada cuenta](docs/capturas/cuentas.png) | ![Metas de ahorro: avance de cada meta y cuánto aportar al mes para llegar a tiempo](docs/capturas/metas.png) |

<p align="center">
  <img src="docs/capturas/panel-celular.png" width="300" alt="Panel en un celular: navegación arriba, resumen del mes y botón flotante de nuevo gasto">
</p>

Más pantallas en [docs/capturas](docs/capturas): créditos, fijos y nómina, proyección y
ajustes.

---

## Cómo se usa en línea

- **No hay registro público.** Solo entra quien recibe una invitación por correo
  («Te invitaron a Control de Gastos»). El enlace lleva a «Define tu contraseña»
  (mínimo 8 caracteres); después se entra con correo y contraseña.
- Si la olvidas, «¿Olvidaste tu contraseña?» en la pantalla de inicio de sesión manda
  «Restablece tu contraseña de Control de Gastos».
- Quien administra invita desde el panel de Supabase (**Authentication > Users >
  Invite user**). Los pasos están en [docs/despliegue.md](docs/despliegue.md).
- La primera petición del día puede tardar unos segundos: el contenedor se apaga a los 3
  minutos sin uso y arranca cuando llega la siguiente.
- Cada persona puede bajar sus datos en *Ajustes → Mis datos*, y respaldarlos y
  restaurarlos cifrados en *Ajustes → Respaldo*.

---

## Cómo pasar tu control de Excel

1. **Da de alta tus tarjetas** en la sección *Tarjetas*, con su día de corte, su día
   límite de pago y su línea de crédito.
2. **Registra tus compras a MSI que ya vienen corriendo** en *Meses sin intereses*.
   Al capturarlas, indica en «Mensualidades ya pagadas» cuántas llevas cubiertas: el
   sistema genera el calendario completo, marca esas como pagadas y calcula el saldo
   restante y la fecha estimada de liquidación.
3. **Registra tus créditos en curso** en *Créditos*: el de nómina, el del auto o
   cualquiera con pagos fijos. Indica en «Pagos ya realizados» cuántos llevas hechos y
   pon como fecha del primer pago la **original del crédito**, no la del próximo: así
   el calendario queda alineado. Si conoces la tasa anual, captúrala y obtendrás la
   tabla de amortización completa.
4. **Configura tu nómina** en *Fijos y nómina* para que cada quincena se te sugiera
   automáticamente (tú confirmas el monto real).
5. **Registra tus servicios y suscripciones** ahí mismo. Los variables, como la luz,
   se capturan con un monto estimado que ajustas al confirmar el cobro.
6. **Define tus presupuestos** por etiqueta en *Presupuestos*.

---

## Qué hace cada sección

| Sección | Para qué sirve |
|---|---|
| **Panel** | Resumen del mes, pagos por vencer, pendientes por confirmar, gráficas y avance de presupuestos y metas. |
| **Gastos** | Captura, búsqueda y edición de gastos, con varias etiquetas por gasto. |
| **Ingresos** | Nómina, bonos y trabajos extra. |
| **Tarjetas** | Estado de cada tarjeta: saldo del periodo, uso de la línea, próximo corte, fecha límite y pagos. |
| **Meses sin intereses** | Compras diferidas, su calendario de mensualidades y cuánto de tu ingreso futuro ya está comprometido. |
| **Créditos** | Créditos de nómina, automotrices, personales e hipotecarios: tabla de amortización, saldo pendiente y fecha de liquidación. |
| **Fijos y nómina** | Plantillas de movimientos recurrentes y confirmación de los que ya vencieron. |
| **Presupuestos** | Presupuesto mensual por etiqueta, con alerta al 80 % y aviso al superar el 100 %. |
| **Metas de ahorro** | Objetivos, aportaciones, porcentaje de avance y ritmo mensual sugerido. |
| **Ajustes** | Etiquetas, umbrales de alerta, exportación de movimientos y «Descargar mis datos». |

---

## Cómo se calculan las cosas

Estas reglas están implementadas en `backend/app/dominio/` y cubiertas por pruebas
automatizadas.

### Periodos de corte

- El **día de corte efectivo** de un mes es `min(día configurado, último día del mes)`.
  Una tarjeta que corta el 31 corta el 30 en abril y el 28 (o 29) en febrero.
- Una compra hecha **el mismo día del corte pertenece a ese corte**.
- El periodo que cierra en una fecha de corte abarca desde el día siguiente al corte
  anterior hasta esa fecha, inclusive. Nunca hay huecos ni traslapes entre periodos.
- La fecha límite de pago es la primera ocurrencia del día configurado que sea
  **estrictamente posterior** al corte, incluso si cae en el año siguiente.
- El periodo de un gasto **no se guarda**: se calcula al consultarlo. Por eso, editar
  la fecha de un gasto lo reubica correctamente sin dejar datos inconsistentes.

### Compras a Meses Sin Intereses

- La mensualidad es `monto total ÷ número de meses` en aritmética entera; el residuo
  de centavos se suma a la **primera** mensualidad, de modo que la suma de todas las
  mensualidades es exactamente el monto total.
- La primera mensualidad se carga al corte que cubre la fecha de compra; cada
  siguiente, al corte del mes posterior, siempre con el recorte a fin de mes.
- Al cambiar el día de corte de una tarjeta con compras en curso, el sistema pide
  confirmación y **solo reprograma las mensualidades pendientes**: las ya pagadas
  conservan su fecha histórica.

### Créditos con pagos fijos

- **La tasa es opcional.** Sin ella, el sistema lleva el control de los pagos y te
  dice cuánto pagarás de más en total (pagos × plazo − monto prestado), pero no puede
  separar capital de interés: esas columnas aparecen con «—». Inventar el reparto
  sería darte una cifra falsa.
- **Con tasa** se calcula la amortización sobre saldos insolutos, igual que el banco:
  el interés de cada periodo es el saldo por la tasa, y lo demás abona a capital. Por
  eso los primeros pagos pagan mucho interés y poco capital, y hacia el final se
  invierte. El **último pago absorbe el ajuste de redondeo**, de modo que el saldo
  cierra exactamente en cero y la suma de los capitales es justo lo que te prestaron.
- El simulador te propone el pago que amortiza el crédito en el plazo dado, pero
  **captura el que realmente te cobran**: los bancos redondean distinto y unos centavos
  de diferencia cambian toda la tabla.
- La fecha del primer pago es la **original del crédito**, aunque ya lleves varios
  pagos hechos: es lo que mantiene el calendario alineado con el del banco.
- Un pago cuya fecha ya pasó y sigue sin marcarse aparece como **pago por registrar**,
  en rojo. El sistema no los marca solo: hasta que tú confirmas, el saldo refleja lo
  que de verdad has pagado.

### Descuento de nómina

Un crédito que se te descuenta del sueldo **no cuenta como gasto del mes**: tu nómina
ya llega neta, así que sumarlo otra vez inflaría tus gastos. Sí aparece en tus
compromisos futuros y en su saldo pendiente, que es donde importa.

El crédito del auto es al revés: lo pagas tú desde tu cuenta, así que sí cuenta como
gasto y consume el presupuesto de la etiqueta que le asignes. Esto se elige al dar de
alta el crédito, en «Forma de pago».

### Pago para no generar intereses

Gastos del periodo **+** mensualidades MSI cargadas a ese corte **−** pagos ya
registrados en el periodo. Nunca es negativo.

### Uso de la línea de crédito

Se calcula como *gastos del periodo en curso + saldo insoluto de todas las compras a
MSI − pagos del periodo*, dividido entre el límite. Es una **aproximación razonable**:
el sistema no se conecta a tu banco ni concilia estados de cuenta, así que la cifra
puede diferir de la que reporta la institución. Sirve para saber si te estás acercando
a tu límite, no como saldo oficial.

### Movimientos recurrentes

Las quincenas y los cobros fijos vencidos se confirman **del más antiguo al más
reciente**. El sistema guarda una sola marca de «hasta dónde vas confirmando», así
que aceptar primero el periodo más nuevo haría desaparecer los anteriores sin aviso;
por eso se pide el orden y se indica cuál toca.

### Presupuestos de un mes nuevo

Un mes empieza sin presupuestos. Si el mes anterior tenía, aparece el botón «Copiar
los del mes anterior»: la herencia es una decisión tuya, no automática. Así, si
decides dejar un mes sin presupuesto, se respeta.

### Gastos del mes

El gasto de un mes incluye las **mensualidades MSI cargadas a un corte de ese mes** y
los **pagos de crédito programados en él**, salvo los que se descuentan de la nómina.
Aunque la compra o el crédito sean de hace meses, el dinero sale este mes, que es lo
que importa para presupuestar. Un gasto con varias etiquetas reparte su monto entre
ellas (el residuo va a la primera), de modo que la suma por etiquetas cuadra con el
total.

---

## Respaldos

- **Por persona, desde la aplicación.** *Ajustes → Respaldo* descarga un archivo `.cgr`
  con todo lo de quien entra, cifrado en el navegador con una contraseña que nunca llega al
  servidor (PBKDF2-SHA256 de 600,000 iteraciones y AES-256-GCM). Con el mismo archivo y su
  contraseña, *Restaurar un respaldo* reemplaza todos los datos de esa persona en una sola
  transacción, después de mostrar qué trae y pedir confirmación. Si pasan 7 días sin
  respaldo, el Panel lo recuerda; el aviso se pospone una semana con «Ahora no» y se apaga
  en *Ajustes → Respaldo*. No hay forma de recuperar un respaldo si se olvida su contraseña.
- **En claro, por persona.** *Ajustes → Mis datos → Descargar mis datos* baja un JSON sin
  cifrar, para llevarse los datos a otra herramienta.

### Exportar a Excel o CSV

En *Ajustes → Exportar movimientos*, eliges un periodo y descargas gastos, ingresos,
mensualidades MSI, pagos a tarjeta y pagos de crédito en `.xlsx` o `.csv`. El CSV se
genera en UTF-8 con BOM para que Excel en español muestre bien los acentos.

Los pagos de crédito que se **descuentan de la nómina** sí aparecen en la exportación,
aunque no cuenten como gasto del mes en el panel. No es una contradicción: la
exportación es el registro de lo que se movió, no el cálculo de lo que gastaste, y
omitirlos escondería dinero que de verdad salió. Se distinguen por su forma de pago
(`descuento_nomina`) y por la marca «(descuento de nómina)» en la descripción, así que
puedes excluirlos en Excel si quieres cuadrar contra la cifra del panel.

---

## Estructura del proyecto

```
CONTROL_GASTOS\
├── CLAUDE.md                Convenciones del proyecto
├── .claude\agents\          Subagentes de revisión (backend, frontend, UI/UX, seguridad, QA, finanzas)
├── backend\
│   ├── app\
│   │   ├── dominio\         Lógica pura: cortes, MSI, recurrencias, moneda
│   │   ├── modelos\         Tablas (SQLAlchemy), nombres en español
│   │   ├── esquemas\        Validación de entrada y salida (Pydantic)
│   │   ├── servicios\       Orquestación y transacciones
│   │   └── rutas\           Endpoints de la API
│   ├── migraciones\         Migraciones de Alembic (Postgres, con RLS)
│   ├── pruebas\             Pruebas automatizadas (pytest)
│   └── Dockerfile           Imagen del contenedor
├── frontend\src\            Interfaz (React + TypeScript)
├── nube\                    Worker de Cloudflare, sus pruebas y scripts de medición
├── nube-mcp\                Worker `gastos-mcp`: servidor MCP con OAuth para conectar una app
├── supabase\                Configuración y plantillas de correo del Supabase local
├── scripts\                 Publicación, migración de datos, restauración y utilidades
│                            (también instalar.bat y run.bat de la versión local)
└── docs\                    Guías de despliegue y de desarrollo local; historia\ guarda
                             el prompt original y las notas pendientes de agosto
```

`scripts\run.bat`, `scripts\instalar.bat` y la base SQLite (`datos\`) son de la versión local anterior.
Siguen en el repositorio solo hasta que se retiren, tras usar la versión en línea unos días.

## Desarrollo en local

Todo corre en tu equipo con el Supabase local (Docker): base, inicio de sesión y
correos atrapados por Mailpit. Nada toca la nube. La guía completa, con las variables
y los puertos, es [docs/desarrollo-local.md](docs/desarrollo-local.md). En corto:

```bat
npx supabase start
backend\.venv\Scripts\python.exe scripts\preparar_base_local.py
```

Pruebas, con Docker abierto y Supabase local en marcha:

```bat
set FINANZAS_URL_BASE_DATOS=postgresql+psycopg://api_finanzas:pruebas-locales@127.0.0.1:55322/postgres
set FINANZAS_URL_MIGRACIONES=postgresql+psycopg://postgres:postgres@127.0.0.1:55322/postgres
set FINANZAS_SUPABASE_URL=http://127.0.0.1:55321
cd backend && .venv\Scripts\python.exe -m pytest -q
cd ..\frontend && npm run pruebas
cd ..\nube && npm run pruebas
```

La suite del backend **vacía las tablas** de `finanzas` en la base local; no la corras
con datos que quieras conservar.

Con el backend en marcha, la documentación de la API está en
<http://127.0.0.1:8766/docs>.

## Cómo se publica

`scripts\desplegar.py --entorno produccion` corre las pruebas, compila la interfaz,
aplica las migraciones y publica el Worker con su contenedor. Se niega a empezar si el
árbol de git tiene cambios sin confirmar. Los pasos para montar producción desde cero
(Supabase, Cloudflare, Resend, migración de datos) y la revisión mensual del
uso están en [docs/despliegue.md](docs/despliegue.md).

El contenedor cobra por horas encendido y Cloudflare no ofrece tope de gasto, así que
la configuración tiene reglas fijas (tamaño, apagado a los 3 minutos, una sola
instancia, registros apagados). Están en `CLAUDE.md`; no las cambies sin revisarlas.

`scripts\desplegar.py` publica además `gastos-mcp`, el servidor MCP (`nube-mcp\`) para conectar
una app a tus finanzas. Cómo se usa está en [docs/mcp.md](docs/mcp.md) y cómo se monta en la
sección «MCP» de [docs/despliegue.md](docs/despliegue.md).

---

## Solución de problemas

**La primera carga tarda o muestra un error de conexión** — El contenedor estaba
dormido. Espera unos segundos y recarga: la primera petición tardó unos 7 s en `standard-1`
al medirla.

**«Inicia sesión para continuar.»** — La sesión expiró o no hay sesión. Entra de nuevo.

**No llega la invitación** — Revisa la carpeta de correo no deseado. Si sigue sin llegar,
mira los registros de envío en Resend y la configuración de SMTP en Supabase
([docs/despliegue.md](docs/despliegue.md)).

**Cambié algo en la interfaz y no lo veo** — Recompila con `cd frontend && npm run build`
(en local) o vuelve a publicar.

## Licencia

[Apache 2.0](LICENSE). Para reportar una vulnerabilidad, lee [SECURITY.md](SECURITY.md).
