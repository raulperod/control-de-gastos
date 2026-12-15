# Revisión de los textos de la interfaz

Fecha: 15/11/2026. Alcance: `frontend/src` (páginas, componentes, `App.tsx`, `sesion/errores.ts`,
`api/cliente.ts` y las utilidades que arman texto). Solo se propone; no se editó ningún archivo.

## Resumen

Revisé unos 1,500 textos visibles. Salieron de 1,638 cadenas y fragmentos de JSX extraídos con el
analizador de TypeScript, a los que les quité claves, selectores, nombres de errores y mensajes
para desarrolladores. Propongo **77 cambios**. La interfaz ya está en buen español de México:
usa tuteo, pretérito simple, «capturar», «celular» y «Todavía no registras», y casi no tiene
palabras infladas ni ganchos. Los patrones que más se repiten son estos:

1. **Punto y coma para encadenar frases** (12 casos), sobre todo en ayudas y errores de sesión.
2. **Dos puntos de revelación** (12 casos, contando dos «Ojo:»), del tipo «X: Y» en
   descripciones y avisos.
3. **Inconsistencias entre pantallas** (10 grupos con cambio): «teléfono»/«celular», «Face ID»
   frente a «Face ID o huella», «expiró»/«venció», «Ver archivados» frente a «Dar de baja», el
   punto final en las confirmaciones, y otros.

Hay casos sueltos: «fallo» por «falla», un pretérito compuesto, dos «Ojo:» coloquiales, rayas en
etiquetas, comas tras complementos cortos, la jerga interna «plantilla» y «fijo» como sustantivo,
un error de concordancia en Detalle de tarjeta y errores que no dicen qué hacer.

## Cambios por archivo

### api/cliente.ts

| Línea | Texto actual | Propuesta | Motivo (corto) |
|---|---|---|---|
| 224 | No hay conexión con el servidor. Revisa tu internet e inténtalo de nuevo. | No hay conexión con el servidor. Revisa tu conexión a internet e intenta de nuevo. | «tu internet» es coloquial; igual que `errores.ts` |
| 279 | No se pudo completar la operación (código ${status}). | No se pudo completar la operación (código ${status}). Intenta de nuevo en un momento. | El error no dice qué hacer |

### componentes/comunes/Basicos.tsx

| Línea | Texto actual | Propuesta | Motivo (corto) |
|---|---|---|---|
| 457 | Ocurrió un error inesperado. | Ocurrió un error inesperado. Intenta de nuevo. | El error no dice qué hacer |
| 533 | Reintentar | Intentar de nuevo | Igual que `ConfigurarVerificacion.tsx:91` (opcional) |

### componentes/comunes/CampoCuenta.tsx

| Línea | Texto actual | Propuesta | Motivo (corto) |
|---|---|---|---|
| 40 | ${nombre} — ${banco} | ${nombre} · ${banco} | La app separa con «·» en todos los demás lados |

### componentes/comunes/DialogoAbonoCapital.tsx

| Línea | Texto actual | Propuesta | Motivo (corto) |
|---|---|---|---|
| 142 | El abono baja el capital que debes. Elige si quieres terminar de pagar antes o pagar menos en cada pago. | El abono baja el capital que debes. Elige si prefieres terminar de pagar antes o que cada pago sea menor. | Repite «pagar… pago» |

### componentes/comunes/Modal.tsx

| Línea | Texto actual | Propuesta | Motivo (corto) |
|---|---|---|---|
| 278 | Tu sesión venció y estos datos no se guardaron, tampoco los de las ventanas de abajo. Entra de nuevo para continuar. | Tu sesión venció y no se guardaron estos datos ni los de las ventanas de abajo. Entra de nuevo para continuar. | «, tampoco…» es un añadido forzado |

### componentes/comunes/SelectorApariencia.tsx

| Línea | Texto actual | Propuesta | Motivo (corto) |
|---|---|---|---|
| 48 | Sigue el modo de Windows; ahora está en ${oscuro/claro}. | Sigue el modo de Windows, que ahora está en ${oscuro/claro}. | Punto y coma de más |
| 49 | Se queda así aunque Windows cambie de modo. Se guarda en este navegador. | Se queda así aunque Windows cambie de modo, y solo en este navegador. | Dos frases para una sola idea |

### componentes/PreguntaDesbloqueo.tsx

| Línea | Texto actual | Propuesta | Motivo (corto) |
|---|---|---|---|
| 11 | Si Face ID falla, el teléfono ofrece su código de desbloqueo; quien lo conozca podrá abrir la app en este equipo. | Si Face ID falla, el celular ofrece su código de desbloqueo, así que quien lo conozca podrá abrir la app en este equipo. | Punto y coma; «celular» como en el resto |
| 29 | ¿Proteger esta sesión con Face ID? | ¿Proteger esta sesión con Face ID o huella? | El texto de abajo y Ajustes dicen «Face ID o huella» |

### paginas/Ajustes.tsx

| Línea | Texto actual | Propuesta | Motivo (corto) |
|---|---|---|---|
| 285 | Es tu único dispositivo; agrega otro antes de quitar este. | Es tu único dispositivo. Agrega otro antes de quitar este. | Punto y coma de más |
| 315 | …Sus códigos ya no servirán para entrar; los demás dispositivos siguen funcionando. Si entraste… | …Sus códigos ya no servirán para entrar, pero los demás dispositivos siguen funcionando. Si entraste… | Punto y coma de más |
| 402 | La sesión de este equipo dejará de estar protegida con Face ID. | La sesión de este equipo dejará de estar protegida con Face ID o huella. | Mismo concepto en todas partes |
| 403 | La llave de acceso queda guardada en el teléfono; puedes borrarla desde los ajustes del teléfono. | La llave de acceso queda guardada en el celular y puedes borrarla desde sus ajustes. | Punto y coma; «celular»; repetía «teléfono» |
| 755 | Uso de tarjeta — nivel medio (%) | Uso medio de tarjeta (%) | Raya en una etiqueta |
| 767 | Uso de tarjeta — nivel alto (%) | Uso alto de tarjeta (%) | Raya en una etiqueta |
| 779 | Presupuesto — alerta (%) | Alerta de presupuesto (%) | Raya en una etiqueta |
| 791 | Presupuesto — excedido (%) | Presupuesto excedido (%) | Raya en una etiqueta |
| 740 | Todos los umbrales deben ser porcentajes enteros mayores a cero. | Todos los umbrales deben ser porcentajes enteros mayores que cero. | Igual que `Basicos.tsx:632` |
| 981 | La fecha inicial es posterior a la final | La fecha inicial es posterior a la final. Cambia una de las dos. | El error no dice qué hacer |
| 1032 | Un archivo JSON con todo lo que has registrado. | Un archivo JSON con todo lo que llevas registrado. | Pretérito compuesto de España |

### paginas/ConfigurarVerificacion.tsx

| Línea | Texto actual | Propuesta | Motivo (corto) |
|---|---|---|---|
| 82 | Protege tus finanzas aunque alguien conozca tu contraseña: además de ella pediremos un código de tu celular. | Además de tu contraseña, te pediremos un código de tu celular, así nadie entra aunque la conozca. | Dos puntos de revelación |

### paginas/Creditos.tsx

| Línea | Texto actual | Propuesta | Motivo (corto) |
|---|---|---|---|
| 69 | No cuenta como gasto del mes: tu sueldo ya llega neto. | No cuenta como gasto del mes porque tu sueldo ya llega neto. | Dos puntos de revelación |
| 495 | Créditos de nómina, automotrices y personales: cuánto llevas pagado y cuánto falta. | Cuánto llevas pagado y cuánto te falta de tus créditos de nómina, automotrices, personales e hipotecarios. | Dos puntos; faltaba el tipo hipotecario |
| 590 | De ese total, tú pagas | De ese total tú pagas | Coma tras complemento corto |
| 936 | . Usa el que realmente te cobran. | . Usa el que te cobran de verdad. | «realmente» como muletilla |
| 1271/1272 | …Márcalo(s) abajo para que el saldo refleje la realidad. | …Márcalo(s) abajo para que el saldo quede al día. | Frase inflada |
| 1366 | Liquidar anticipadamente | Liquidar por anticipado | Igual que el título del diálogo (l. 1558) |

### paginas/Cuentas.tsx

| Línea | Texto actual | Propuesta | Motivo (corto) |
|---|---|---|---|
| 175 | …con el saldo que tienen hoy. Desde ahí, cada gasto, ingreso o pago… | …con el saldo que tienen hoy. Desde ahí cada gasto, ingreso o pago… | Coma tras complemento corto |
| 209 | Del periodo que sigue corriendo: tu banco te lo paga día con día. Lo de periodos ya cerrados está abajo, en «Rendimientos por registrar». | Es del periodo que sigue corriendo y tu banco te lo paga día con día. Lo de periodos ya cerrados está abajo, en «Rendimientos por registrar». | Dos puntos de revelación |
| 501 | Escribe el saldo; puede ser cero. | Escribe el saldo, aunque sea cero. | Punto y coma de más |
| 571 | …lo moverá; no vuelvas a registrar lo que el banco ya descontó. | …lo moverá, así que no vuelvas a registrar lo que el banco ya descontó. | Punto y coma de más |
| 581 | Solo cuenta lo registrado con fecha posterior. Sin fecha cuenta todo lo registrado con la cuenta, desde siempre. | Solo cuenta lo registrado después de esa fecha. Si la dejas vacía, cuenta todo lo registrado con la cuenta. | «Sin fecha cuenta todo» se lee mal |
| 759 | «X» tiene movimientos o algo la usa, así que no se borra: se desactivará. Dejará de ofrecerse… | «X» tiene movimientos o algo la usa, así que se desactivará en lugar de borrarse. Dejará de ofrecerse… | Dos puntos de revelación |
| 760 | …Cierra y vuelve a intentarlo. | …Cierra esta ventana e intenta de nuevo. | «Cierra» qué; misma fórmula que el resto |
| 993 | Ya coincide con el saldo de la app: no hay nada que ajustar. | Ya coincide con el saldo de la app, así que no hay nada que ajustar. | Dos puntos de revelación |
| 1301 | Escribe lo que te abonaron; puede ser cero. | Escribe lo que te abonaron, aunque sea cero. | Punto y coma de más |
| 1311–1314 | …así que el cálculo da $0.00. Puedes confirmar en cero para cerrar el mes. No se registra ningún ingreso y la cuenta deja de pedirte este abono. | …así que el cálculo da $0.00. Puedes confirmarlo en cero para cerrar el mes, sin registrar ningún ingreso, y la cuenta dejará de pedirte este abono. | Frases cortas en cadena |
| 1405 | Abre tu banco, mira cuánto lleva generado y captúralo aquí. El cálculo es una estimación con la tasa que registraste. Lo que cuenta es tu estado de cuenta. | Abre tu banco, mira cuánto lleva generado y captúralo aquí. El cálculo es una estimación con la tasa que registraste, pero lo que cuenta es tu estado de cuenta. | Frases cortas en cadena |

### paginas/DetalleTarjeta.tsx

| Línea | Texto actual | Propuesta | Motivo (corto) |
|---|---|---|---|
| 156 | Si ya pagaste en el banco, anótalo en un solo pago. | Si ya pagaste en el banco, regístralo en un solo pago. | La app dice «registrar» en todos lados |
| 185 | Corte del X · Pasó la fecha de pago el Y | Corte del X · pasó la fecha de pago el Y | Mayúscula tras «·»; la otra rama va en minúscula |
| 596–608 | Registras de una vez el corte sin registrar, hasta el del X, que suman $Y. | Registras de una vez el corte sin registrar (o los N cortes), hasta el del X, por un total de $Y. | Concordancia: «el corte… que suman» |
| 627–634 | Ojo: además arrastras $X de cortes ya cerrados, que se paga aparte, en «Cortes por pagar». | Además arrastras $X de cortes ya cerrados, que se paga aparte en «Cortes por pagar». | «Ojo:» coloquial con dos puntos; coma de más |
| 700 | Si el monto no alcanza a cubrir lo pendiente de esos cortes, el pago se rechaza y te dice cuánto es. | Si el monto no alcanza a cubrir lo pendiente de esos cortes, el pago se rechaza y verás cuánto suman. | Sujeto raro («el pago te dice»); «cuánto es» es vago |
| 701 | Si el monto no alcanza a cubrirlas, el pago se rechaza y te dice cuánto suman. | Si el monto no alcanza a cubrirlas, el pago se rechaza y verás cuánto suman. | Igual que la anterior |
| 399 | La tarjeta indicada no es válida. | No encontramos esta tarjeta. Vuelve a Tarjetas y elígela de la lista. | El error no dice qué hacer |

### paginas/Ingresos.tsx

| Línea | Texto actual | Propuesta | Motivo (corto) |
|---|---|---|---|
| 633–635 | Este ingreso viene de una cuenta de ahorro. Si cambias su monto aquí, el saldo de la cuenta no cambia. Para ajustarlo, ve a Cuentas. | Este ingreso viene de una cuenta de ahorro y, si cambias aquí su monto, el saldo de la cuenta no cambia. Para ajustarlo ve a Cuentas. | Tres frases cortas; coma tras complemento corto |

### paginas/IniciarSesion.tsx

| Línea | Texto actual | Propuesta | Motivo (corto) |
|---|---|---|---|
| 68 | Tu sesión expiró. Inicia sesión de nuevo. | Tu sesión venció. Inicia sesión de nuevo. | El resto de la app dice «venció» (ver inconsistencias: el backend manda el mismo texto) |

### paginas/Metas.tsx

| Línea | Texto actual | Propuesta | Motivo (corto) |
|---|---|---|---|
| 53 | Aún no hay suficientes aportaciones para estimar | Todavía no hay suficientes aportaciones para estimar cuándo la alcanzas. | Le falta el objeto y el punto; la app usa «Todavía» |
| 62 | Vas atrasado: tu ritmo es $X al mes y necesitas $Y | Tu ritmo es de $X al mes y necesitas $Y para llegar a tiempo. | Dos puntos; «atrasado» supone el género y ya lo dice la insignia «Atrasada» |
| 70 | Al ritmo actual (~$X al mes) la alcanzas en julio de 2027 | Al ritmo actual, de unos $X al mes, la alcanzas en julio de 2027. | «~» no es texto de interfaz; falta el punto |
| 141 | Aportación de $X registrada en “Meta” | Aportación de $X registrada en «Meta» | La app usa comillas latinas en todo lo demás |
| 421 | Opcional; sirve para sugerir un ritmo | Opcional. Sirve para sugerir un ritmo. | Punto y coma; igual que `Creditos.tsx:881` |
| 558 | …Solo se elimina esta aportación; la meta y las demás se conservan. | …Solo se elimina esta aportación y se conservan la meta y las demás. | Punto y coma de más |

### paginas/Msi.tsx

| Línea | Texto actual | Propuesta | Motivo (corto) |
|---|---|---|---|
| 694 | {alias} — corte día {n} | {alias} · corte día {n} | Separador «·», como en el resto |
| 959 | Liquidar anticipadamente | Liquidar por anticipado | Igual que el título del diálogo (l. 1137) |
| 989 | Ojo: su monto también se recalcula, así que lo que la aplicación considera «ya pagado» cambiará… | Eso sí, su monto también se recalcula, así que lo que la app considera «ya pagado» cambiará… | «Ojo:» coloquial; «app» como en el resto |
| 1186 | …Seguirán marcadas, pero su monto se recalcula con los datos nuevos: lo que la aplicación considera «ya pagado» cambiará. | …Seguirán marcadas, pero su monto se recalcula con los datos nuevos, así que lo que la app considera «ya pagado» cambiará. | Dos puntos de revelación; «app» |

### paginas/Panel.tsx

| Línea | Texto actual | Propuesta | Motivo (corto) |
|---|---|---|---|
| 244 | Además, hay $X en pagos sin registrar. | Además hay $X en pagos sin registrar. | Coma tras un adverbio corto |

### paginas/Presupuestos.tsx

| Línea | Texto actual | Propuesta | Motivo (corto) |
|---|---|---|---|
| 189 | Cuánto piensas gastar por etiqueta y cómo vas contra ese plan. | Cuánto piensas gastar por etiqueta y cómo vas con ese plan. | «contra el plan» es calco de *against* |
| 408 | Escribe un monto válido mayor a cero o deja el campo vacío. | Escribe un monto mayor que cero o deja el campo vacío. | «válido» sobra; «mayor que», como en `Basicos.tsx` |

### paginas/Proyeccion.tsx

| Línea | Texto actual | Propuesta | Motivo (corto) |
|---|---|---|---|
| 43 | Con cuánto te quedas cada mes: lo que entra menos lo que sale. | Con cuánto te quedas cada mes después de restar lo que sale a lo que entra. | Dos puntos de revelación |
| 102 | No tienes nómina ni ingresos fijos: la proyección no incluye ingresos futuros. | No tienes nómina ni ingresos fijos, así que la proyección no incluye ingresos futuros. | Dos puntos de revelación |

### paginas/Recurrentes.tsx

| Línea | Texto actual | Propuesta | Motivo (corto) |
|---|---|---|---|
| 296 | No se intentó porque falló una anterior del mismo fijo. | No se intentó porque falló una anterior del mismo movimiento. | «fijo» como sustantivo es jerga interna |
| 302 | Tras un fallo se detienen las siguientes de la misma plantilla para no saltarse ninguna. Puedes reintentarlas… | Si una falla, se detienen las siguientes del mismo movimiento para no saltarse ninguna. Puedes reintentarlas… | «fallo» (España); «plantilla» es jerga interna |
| 345 | Las siguientes de este fijo quedan sin marcar porque se confirman en orden. | Las siguientes de este movimiento quedan sin marcar porque se confirman en orden. | «fijo» como sustantivo |
| 583 | Ver archivados | Ver dados de baja | La acción y la insignia dicen «Dar de baja» y «Dada de baja» |
| 794 | Editar la plantilla | Editar el movimiento | «plantilla» es jerga interna (solo es el título de respaldo) |
| 817–818 | El monto nuevo solo aplica de aquí en adelante. Los movimientos que ya confirmaste no se tocan. | El monto nuevo aplica de aquí en adelante y no cambia los movimientos que ya confirmaste. | Dos frases para una sola idea |
| 908 | Dejará de proponerte cobros y pagos. Los movimientos que ya confirmaste se conservan. Si solo quieres pausarlo, usa «Dar de baja». | Dejará de proponerte cobros y pagos, y los movimientos que ya confirmaste se conservan. Si solo quieres pausarlo, usa «Dar de baja». | Frases cortas en cadena |
| 479 | Captura una descripción y un monto mayor a cero. | Captura una descripción y un monto mayor que cero. | Igual que `Basicos.tsx:632` |
| 1207 | 31 = último día del mes | Si eliges 31, en meses más cortos se ajusta al último día. | El símbolo «=» no es texto; igual que Tarjetas y Créditos |

### sesion/errores.ts

| Línea | Texto actual | Propuesta | Motivo (corto) |
|---|---|---|---|
| 19 | Tu sesión venció. Vuelve a iniciar sesión. | Tu sesión venció. Inicia sesión de nuevo. | El mismo aviso decía tres cosas distintas |
| 21 | El código no coincide. Escribe el que muestra tu app ahora; si sigue fallando, revisa que la hora de tu celular esté al día. | El código no coincide. Escribe el que muestra tu app ahora y, si sigue fallando, revisa que la hora de tu celular esté al día. | Punto y coma de más |
| 22 | Demasiados intentos. Espera un minuto y vuelve a intentarlo. | Demasiados intentos. Espera un minuto e intenta de nuevo. | Igual que la línea 12 |
| 25 | Primero verifica el código de tu app autenticadora; después podrás definir tu contraseña. | Primero verifica el código de tu app autenticadora y después podrás definir tu contraseña. | Punto y coma de más |

## Inconsistencias entre pantallas

| Concepto | Formas que conviven | Forma propuesta |
|---|---|---|
| El dispositivo móvil | «teléfono» (PreguntaDesbloqueo, Ajustes) y «celular» (Ajustes, Configurar verificación, errores) | **celular**. «Este equipo» se queda para el aparato donde corre la app, que puede ser computadora |
| Desbloqueo biométrico | «Face ID» a secas (título de PreguntaDesbloqueo, Ajustes l. 402) y «Face ID o huella» (el resto) | **Face ID o huella** |
| Sesión vencida | «venció» (cliente, Modal, errores) y «expiró» (IniciarSesion). Además: «Entra de nuevo para continuar», «Vuelve a iniciar sesión» e «Inicia sesión de nuevo» | **Tu sesión venció.** Luego «Inicia sesión de nuevo» en la pantalla de entrada, y «Entra de nuevo para continuar» donde hay botón «Entrar de nuevo». El backend manda «Tu sesión expiró. Inicia sesión de nuevo.» (aparece en `cliente.prueba.ts`), así que hay que cambiarlo allá también o dejar «expiró» en los dos lados |
| Reintento | «Intenta de nuevo» (la mayoría), «inténtalo de nuevo», «vuelve a intentarlo», el botón «Reintentar» y el botón «Intentar de nuevo» | Mensajes: **Intenta de nuevo**. Botones: **Intentar de nuevo** |
| Comparación con cero | «mayor que cero» (Basicos) y «mayor(es) a cero» (Ajustes, Presupuestos, Recurrentes) | **mayor que cero**. Las dos formas se usan en México; el punto es usar una sola |
| Archivar y dar de baja | Metas: «Archivar», «Archivada», «Ver archivadas» (coherente). Fijos y nómina: «Dar de baja», «Dada de baja» y el interruptor «Ver archivados» | En Fijos y nómina, **Ver dados de baja** |
| Liquidar antes de tiempo | Botón «Liquidar anticipadamente» y título «Liquidar… por anticipado» (Créditos y MSI) | **Liquidar por anticipado** |
| Separador en datos compuestos | «·» en casi todo y «—» en CampoCuenta y en el selector de tarjeta de MSI | **·** |
| La aplicación | «la app» (más de 15 veces) y «la aplicación» (MSI l. 989 y 1186, el mensaje de carga en `main.tsx`) | **la app** en el texto corrido. «Secciones de la aplicación» (aria-label) y «No se pudo cargar la aplicación» pueden quedarse. *Decisión del dueño:* la regla 1 de CLAUDE.md pide evitar anglicismos. Si «app» cuenta como uno, la unificación va al revés, hacia «aplicación», y abarca «app autenticadora» |
| Punto final en confirmaciones breves | Con punto: «Contraseña cambiada.», «Umbrales guardados.», «Retención guardada.». Sin punto: «Archivo descargado», «Gasto eliminado», «Ingreso eliminado», «Presupuestos de … guardados», «Rendimiento de … registrado en …» | **Sin punto**: son avisos de una línea, como los de deshacer. Los mensajes de `llaveDeAcceso.ts` («Se canceló la verificación»…) tampoco llevan punto, mientras que `errores.ts` sí; los errores, con punto |
| Tarjeta | Navegación «Tarjetas», títulos «Tarjetas de crédito», botón «Nueva tarjeta» y diálogo «Nueva tarjeta de crédito» | **Se deja así.** La forma corta va en la navegación y en los botones, y la larga en los títulos, que es razonable |
| Fijos y nómina | Navegación, título, Panel y Proyección dicen «Fijos y nómina». «Recurrentes» solo aparece en la ruta | **Se deja así.** El texto visible ya es coherente. Lo único que se cuela es «fijo» como sustantivo y «plantilla» (ver Recurrentes) |
| Dinero disponible | «Dinero disponible» en Panel y en Cuentas | **Se deja así**, es coherente |

## Pruebas afectadas

Busqué con grep, en los 59 archivos `*.prueba.ts(x)` de `frontend/src`, cada texto literal y
cada fragmento que se cambiaría. Las propuestas que no aparecen en la tabla no rompen ninguna
prueba.

| Cambio | Prueba que busca el texto |
|---|---|
| `cliente.ts:224` («Revisa tu internet…») | `api/cliente.prueba.ts:127` (literal) |
| `Basicos.tsx:533` («Reintentar») | `componentes/comunes/EstadoConsulta.prueba.tsx:130, 136, 140, 143` (botón por nombre) |
| `PreguntaDesbloqueo.tsx:11` («Si Face ID falla, el teléfono…») | `componentes/PreguntaDesbloqueo.prueba.tsx:55` y `paginas/Ajustes.prueba.tsx:254` (literal) |
| `PreguntaDesbloqueo.tsx:29` (título) | `componentes/PreguntaDesbloqueo.prueba.tsx:44` (diálogo por nombre) |
| `Modal.tsx:278` (sesión vencida, con ventanas de abajo) | `componentes/comunes/Modal.prueba.tsx:337` (literal). La variante corta de la l. 279 no cambia (`App.prueba.tsx:334`, `Modal.prueba.tsx:278`, `ProveedorSesion.prueba.tsx:407`) |
| `SelectorApariencia.tsx:49` | `SelectorApariencia.prueba.tsx:48` usa `/aunque Windows cambie de modo/`, que la propuesta conserva, así que **no se rompe** |
| `Ajustes.tsx:285` («Es tu único dispositivo; …») | `paginas/Ajustes.prueba.tsx:160` (literal) |
| `Ajustes.tsx:402` («…protegida con Face ID») | `paginas/Ajustes.prueba.tsx:300` usa `toContain`, así que agregar «o huella» lo deja pasar. Conviene ajustarla de todos modos |
| `Ajustes.tsx:403` («ajustes del teléfono») | `paginas/Ajustes.prueba.tsx:301` (`toContain("ajustes del teléfono")`) |
| `Ajustes.tsx:981` («La fecha inicial es posterior a la final») | `paginas/Ajustes.prueba.tsx:460` (`getByText` exacto) |
| `Ajustes.tsx:1032` («…has registrado.») | `paginas/Ajustes.prueba.tsx:337` (literal) |
| `Ajustes.tsx:930` («Archivo descargado») | Sin cambio propuesto. Si se unificara el punto final hacia «con punto», romperían `Ajustes.prueba.tsx:418–439` |
| `Cuentas.tsx:759` («no se borra: se desactivará») | `paginas/Cuentas.prueba.tsx:443, 492` (`/no se borra: se desactivará/`) |
| `Cuentas.tsx:571` | `Cuentas.prueba.tsx:551` usa `/Lo que muestra tu banco ahora/`, que se conserva, así que **no se rompe** |
| `Cuentas.tsx:993` | `Cuentas.prueba.tsx:336` usa `/Ya coincide/`, que se conserva, así que **no se rompe** |
| `DetalleTarjeta.tsx:185` («Pasó» → «pasó») | `paginas/DetalleTarjeta.prueba.tsx:195` (`/Pasó la fecha de pago el 25\/01\/2026/`, distingue mayúsculas). `Panel.prueba.tsx:207` busca el mismo texto, pero en el Panel, que no cambia |
| `Metas.tsx:53, 62, 70, 141` | `paginas/Metas.prueba.tsx:112` (l. 53), `:103` (l. 62), `:89` (l. 70), `:124, 146` (l. 141), todos `getByText` exacto |
| `Panel.tsx:244` («Además, hay») | `paginas/Panel.prueba.tsx:228` (literal) |
| `Proyeccion.tsx:102` | `paginas/Proyeccion.prueba.tsx:79` (literal). La l. 96 usa `/No tienes nómina ni ingresos fijos/`, que se conserva |
| `Recurrentes.tsx:296` («…del mismo fijo.») | `paginas/Recurrentes.prueba.tsx:385` (literal) |
| `Recurrentes.tsx:345` («…de este fijo…») | `paginas/Recurrentes.prueba.tsx:350` (literal) |
| `Recurrentes.tsx:583` («Ver archivados») | `paginas/Recurrentes.prueba.tsx:164` (interruptor por nombre). `Controles.prueba.tsx` usa «Ver archivadas» con su propio componente de prueba, así que no se afecta |
| `Recurrentes.tsx:794` («Editar la plantilla») | **No se rompe.** En `Recurrentes.prueba.tsx:426, 474` es solo la clave de un objeto, y el diálogo se busca por «Editar «Nómina Ejemplo»» |
| `errores.ts:21` (código no coincide) | `sesion/ProveedorSesion.prueba.tsx:689` (literal) |
| `errores.ts:22` («…vuelve a intentarlo.») | `sesion/ProveedorSesion.prueba.tsx:703` (literal) |
| `IniciarSesion.tsx:68` («Tu sesión expiró…») | `sesion/PantallasSesion.prueba.tsx:592, 608` (literal). El mismo texto llega del backend (`api/cliente.prueba.ts:143, 159, 179, 212, 249`), así que el cambio hay que coordinarlo con el backend |

Los demás cambios no tienen pruebas que busquen su texto: los de Créditos, MSI y Tarjetas, el
resto de DetalleTarjeta, Ingresos, Presupuestos, ConfigurarVerificacion, DialogoAbonoCapital,
CampoCuenta, `cliente.ts:279`, `Basicos.tsx:457`, `errores.ts:19 y 25`, el resto de Cuentas y el
resto de Recurrentes.

Una nota sobre DetalleTarjeta: sus pruebas (l. 196, 352 y 370) prohíben «venció», «vencid» y
«se te pasó» en esa pantalla. Ninguna propuesta de esa pantalla las usa.
