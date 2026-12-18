# Solicitudes diarias — página pública

Reemplaza "un Microsoft Forms por cliente" por una sola página pública reutilizable.
El cliente recibe un enlace único (`https://<dominio>/#/c/<token>`); la página lee el
token del fragmento (`#`, nunca llega al servidor por URL ni queda en logs), lo borra
de la barra de direcciones de inmediato y lo manda en el **cuerpo** de la solicitud a
`/api`. La identidad (cliente, contrato, servicios autorizados) se resuelve siempre en
el servidor — esta página nunca decide ni envía `ClienteId`/`ContratoId`.

Repositorio separado a propósito del ERP (`erp-inka-coya-hoteleria`): esta página es
pública y sin autenticación, el ERP es interno y autenticado — no deben compartir
código ni confianza.

## Estructura

```
index.html, app.js, styles.css   — la página pública (HTML/CSS/JS plano, sin frameworks)
plantilla.js                     — crea y lee la plantilla Excel en el navegador (sin librerías)
staticwebapp.config.json         — encabezados de seguridad (Referrer-Policy, etc.)
api/
  channel/resolve/               — POST /api/channel/resolve  (token → nombre cliente + servicios)
  requests/                      — POST /api/requests         (token + servicios → escribe en SharePoint)
  requests-plan/                 — POST /api/requests/plan    (plan de varios días leído de la plantilla Excel)
  shared/                        — Graph API sin SDK (fetch nativo de Node), hash SHA-256, reglas de plazo/Chile
```

Sin dependencias npm para el código de negocio — solo `fetch`/`crypto` nativos de Node
18+, para minimizar superficie de ataque en algo que maneja un secreto de aplicación.

## Plan por plantilla de Excel

Pestaña «Cargar plan (Excel)»: algunos clientes trabajan con una proyección y escribir día por día
es lento. La página arma una plantilla **distinta para cada cliente** (sus servicios autorizados, sus
días de servicio, su plazo y su contrato — todo viene de `/api/channel/resolve`), el cliente la completa
y la sube.

- El Excel se crea y se lee **en el navegador** (`plantilla.js`, sin librerías: un .xlsx es un zip con XML).
  El servidor nunca abre el archivo: recibe solo los números ya leídos y los **vuelve a validar** igual que
  una solicitud diaria (`api/shared/planCore.js`): servicios autorizados, días de servicio, cantidades 0–500,
  horario HH:MM en colaciones, máximo 62 días hacia adelante y 300 líneas.
- Dos pasos contra `/api/requests/plan`: primero `confirmar:false` (resumen, no escribe nada), luego
  `confirmar:true` (escribe). Casilla en blanco = no se toca ese día; un **0** = ese servicio NO se pide ese día.
- La plantilla lleva el código del canal; una plantilla de otro cliente se rechaza.
- Idempotente: el mismo archivo reenviado no duplica (misma `ClaveFila`); si falló a medias, reenviarlo completa
  solo lo que faltó. Un archivo nuevo para días ya pedidos se guarda como **Reemplazo** (no sobrescribe).
- Fuera de plazo no se rechaza: esas líneas quedan «Extraordinaria pendiente», como en la solicitud diaria.
- El límite de envíos (30 por 5 min) cuenta **envíos**, no filas, para que un plan de muchas líneas no bloquee el canal.

Pruebas: `cd api && npm test` y luego `node pruebas/_planCore.test.js && node pruebas/_plantilla.test.js && node pruebas/_requestsPlan.test.js` (incluye crear→llenar→leer la plantilla y el endpoint con SharePoint simulado).

## App del celular de hospedaje (camareras, supervisoras, recepción)

Página `camareras.html` (+ `camareras.js`) y una sola Function con ruta `/api/hk/<acción>` (`api/hk/index.js`).
Es la otra mitad de la pestaña «Piezas y personal» del ERP: allá se cargan casas, piezas y personas; acá se registra el día.

- **Entrada personal, no por enlace compartido**: código (CAM-001, SUP-001…) + PIN de 6 dígitos de `ICH_PERSONAL_HOSPEDAJE`
  (PBKDF2 igual que los canales; 5 intentos → bloqueo de 15 min por persona). Sesión de 12 h firmada (`signStaffSession`) que
  muere si se desactiva a la persona o se genera un PIN nuevo. Un código inexistente responde igual que un PIN malo.
- **QR**: casa = `camareras.html#/c/<id casa>`, pieza = `camareras.html#/c/<id casa>/<número>`. No llevan ningún secreto: sin el PIN no abren nada.
- **Parte diario** (`ICH_PARTE_PIEZA`, una fila por día y pieza, clave única `fecha|pieza`): ocupada / vacía / sale hoy, empresa o contrato
  (solo los vinculados a esa casa ese día, validado en el servidor), personas, camas, limpieza, sábanas, aseo a fondo, «sin daños».
  La camarera registra hoy o ayer; la supervisora corrige hasta 14 días atrás. Cada cambio queda en `ICH_PARTE_CAMBIOS` con quién lo hizo.
- **Cierre del día** por casa (`ICH_CIERRE_CASA`): solo la supervisora, y solo si todas las piezas activas tienen parte. Un día cerrado no se edita
  hasta que ella lo reabre con un motivo. Solo los días cerrados alimentan el EDP de hospedaje.
- **Revisión al azar** de hasta 3 piezas por camarera y día (elegidas por un orden fijo según la fecha), con resultado Conforme/Observada.
- **Daños** (en `ICH_INCIDENCIAS`): *Desgaste* (no se cobra) o *Posible mal uso* (foto obligatoria; la supervisora lo confirma y avisa al cliente;
  queda «Por revisar» para el cobro). Guarda qué contrato ocupaba la pieza ese día.
- **Insumos a Bodega** (`ICH_SOLICITUDES_INSUMOS`): por casa, pieza opcional, queda quién pidió. No hay toallas en el catálogo.
- **Registros BPM** (solo supervisora; `#/bpm` o `#/bpm/<código del formato>` desde el QR): las hojas de temperatura, higiene y limpieza siguen en papel; la supervisora sube la **foto de la hoja** y anota mínima/máxima (o «fuera de límite», o cumple/no cumple). El servidor compara contra los límites del formato (lista `ICH_BPM_FORMATOS`, que siembra el ERP) y decide «Conforme» o «Fuera de límite»; fuera de límite exige decir qué se hizo y queda con acción correctiva pendiente en el ERP. Fotos en `BpmFotos/AAAA-MM/` de la biblioteca del sitio; registros en `ICH_BPM_REGISTROS` (clave de envío única: un doble toque no duplica). Acciones `bpm-list` y `bpm-record`.
- Sin modo sin conexión (hay señal en todas las casas).

Pruebas (SharePoint simulado en memoria): `node pruebas/_hkCore.test.js && node pruebas/_hk.test.js && node pruebas/_bpm.test.js`.
El ERP debe haberse abierto antes con una cuenta administradora para que existan las listas nuevas (esquema 3.67.0).

## Checklist antes de salir con un vehículo (`camareras.html#/veh/<patente>`, acciones `vehiculo-list`, `vehiculo-scan`, `salida-record`)

- Cada vehículo de Mantención › Vehículos del ERP (`ICH_VEHICULOS`) lleva pegado un QR con su patente (el ERP los imprime). El conductor lo escanea, entra con su código y PIN (cualquier rol: el que maneje) y responde.
- **Cómo está él**: horas dormidas (mínimo **6**), si tiene sueño o está muy cansado, si tomó un remedio que da sueño o alcohol en las últimas 12 horas, y si se siente bien de salud. **Cómo está el vehículo**: 18 preguntas del checklist de «Vehículo liviano» de Inka Coya Transportes (las ★ importantes no aceptan «No aplica»). Kilometraje del tablero (nunca menor al último).
- El servidor decide **Apto / No apto** (nunca el celular): no apto si durmió menos de 6 horas, tiene sueño, tomó remedio o alcohol, no se siente bien o falla una pregunta importante. Una falla menor queda anotada pero deja salir. Toda falla pide observación.
- Se guarda en `ICH_SALIDAS_VEHICULO` (clave de envío única: un doble toque no duplica) con fecha y hora de Chile; el kilometraje deja al día el aviso «Toca mantención» del ERP. Las salidas «No apto» le aparecen al Jefe/a de Operaciones en el ERP para que deje escrita su decisión.
- Lógica: `api/shared/salidaCore.js`. Pruebas: `node pruebas/_salida.test.js`. Requiere el ERP v1.272+ (esquema 3.111.0) abierto una vez con una cuenta administradora.

## Menú por trabajador (`menu.html` + `menu.js`, API `/api/menu/<acción>`)

Cada trabajador elige, día por día, su **almuerzo y/o cena**: Normal, Hipocalórico o No come. Quien no elige = Normal (no se guarda nada). El ERP suma las elecciones por empresa, día y comida (Solicitudes → «Menú de trabajadores») y las lleva a Solicitudes.

- **Un enlace/QR por empresa** (contrato): `menu.html#/m/<token>`. El token va en el fragmento, se borra de la barra y se compara por hash (igual que los demás canales). Lista `ICH_MENU_CANALES`, que genera el ERP.
- **No es una página abierta**: el trabajador escribe su RUT y debe estar en la lista `ICH_COMENSALES` **de esa empresa** (RUT normalizado, sin puntos ni guion, con dígito verificador válido). Se le saluda solo por su primer nombre. Máximo 20 RUT fallidos por enlace en 10 minutos (en memoria de la instancia: es freno de mejor esfuerzo, no una cuota exacta).
- **Qué se ofrece lo decide el servidor**: comidas con tarifa activa del contrato (`Almuerzo`, `Cena`), «Hipocalórico» solo si hay tarifa de `… hipocalórico/a`, solo días en que el contrato opera, desde hoy hasta 14 días adelante, y hasta las **10:00 del mismo día** del servicio (fijo, hora de Chile; el campo `HoraCorte` ya no se usa). Se puede cambiar hasta esa hora: la última elección reemplaza a la anterior (celular o tótem). En el tótem solo se elige la **cena**, al pasar por el desayuno (acción `/api/totem/eleccion`).
- **Menú del día**: se muestra desde la minuta vigente del ERP (`ICH_MINUTAS_DIARIAS`, no borradores) si existe ese día.
- **Qué se guarda** (`ICH_MENU_ELECCIONES`, una fila por RUT, contrato, día y comida; clave única): RUT, fecha, comida, opción, hora de registro y canal. **Sin nombres, sin salud en texto libre.** El ERP borra las elecciones de más de 30 días.
- Doble toque seguro: un cambio repetido actualiza la misma fila.
- Lógica: `api/shared/menuCore.js` (reglas puras), `menuHandlers.js` (acciones), `menuRepository.js` (Graph). Pruebas: `node pruebas/_menu.test.js`.
- Requiere haber abierto el ERP v1.179+ con una cuenta administradora (esquema 3.88.0: crea `ICH_MENU_CANALES`, `ICH_COMENSALES`, `ICH_MENU_ELECCIONES`). La app de Entra ya tiene `Sites.Selected` sobre el sitio, así que no hay permisos nuevos.

## Ficha de ingreso por link (`ficha.html#/f/<token>`, API `/api/ficha/resolve` y `/api/ficha/submit`)

- RR.HH. crea el link en el ERP (Personas › Contratar › «Ficha por link») con el RUT y el cargo: fila en `ICH_FICHA_LINKS` con solo el hash del token, vence en 7 días.
- El trabajador nuevo llena su ficha en el celular (datos, previsión, cuenta, contacto de emergencia, tallas de polera, chaqueta, pantalón, zapato y primera capa, y 3 preguntas), revisa el resumen y acepta la declaración.
- `resolve` devuelve solo el cargo y las listas de opciones: nunca datos de nadie. `submit` vuelve a validar todo en el servidor (`api/shared/fichaCore.js`), exige que el RUT coincida con el del link (5 errores anulan el link) y deja la fila «Recibida». Un solo envío por link.
- En el ERP, Irma revisa la ficha, la usa para contratar (queda «Aceptada») e imprime «Lo que debes traer».
- Requiere ERP v1.282 (esquema 3.113.0). Pruebas: `node pruebas/_ficha.test.js`.

## Qué falta para desplegar (requiere permisos que no tengo)

1. **Entra ID App Registration**, con permiso de aplicación (no delegado)
   `Sites.Selected` de Microsoft Graph, consentido por un administrador.
2. **Autorizar esa app contra el sitio de Hotelería únicamente** (no todo el tenant) —
   se hace con una llamada a Graph `POST /sites/{site-id}/permissions` con el sitio
   exacto, o desde SharePoint admin center → Sitios → Permisos activos.
3. Un **Azure Static Web App** (plan gratuito) conectado a este repositorio, con estas
   variables de configuración de la app (nunca en el repo):
   - `ENTRA_TENANT_ID`, `ENTRA_CLIENT_ID`, `ENTRA_CLIENT_SECRET`
   - `SHAREPOINT_SITE_ID` (formato `hostname,collectionId,siteId` — se obtiene una vez
     con `GET https://graph.microsoft.com/v1.0/sites/inkacoya.sharepoint.com:/sites/InkaCoyaHoteleria`)
4. (Opcional pero recomendado) un dominio propio como `solicitudes.inkacoya.cl`
   apuntando al Static Web App — mientras tanto sirve el dominio `*.azurestaticapps.net`
   que Azure asigna solo.

Instrucciones exactas de dónde hacer clic para cada paso se las doy por separado
cuando lleguemos ahí — no se puede avanzar sin que Francisca las autorice.

## Tótem del casino (`totem.html` + `totem.js`, API `/api/totem/<acción>`)

- Tablet Panasonic con pistola lectora (escribe como teclado) e impresora Epson TM-T88 por USB. Se abre una vez con `totem.html#/t/<llave>` (el ERP muestra el enlace en Solicitudes → Menú de trabajadores → «Tótem del casino»); la llave queda guardada en la tablet.
- La llave es una fila «Tótem» de `ICH_MENU_CANALES` (no sirve como QR de los trabajadores, ni al revés).
- Al pasar el carnet: el QR trae un enlace del Registro Civil con `RUN=<rut>`; el servidor lo convierte en RUT (`parseScannedRut`, tolera teclados cambiados), busca al comensal, toma lo que eligió en el celular (sin elección = Normal; el supervisor puede cambiarlo y queda lo entregado) y registra un vale por RUT, día y comida en `ICH_MENU_VALES` (90 días). Si pasa dos veces avisa antes de reimprimir. El voucher es mínimo (3-4 líneas): nombre, empresa y RUT, comida con hora y fecha y, en el desayuno, la cena elegida (trazabilidad). Al pasar por el desayuno antes de las 10:00 elige la cena y recién ahí se imprime. Tema de temporada (Navidad, Año Nuevo) por fecha en `THEMES` de `totem.js`. Las lecturas que casi no cambian se guardan 45 s en memoria (`cacheMs`).
- Comida por hora de Chile: desayuno hasta 11:30, almuerzo hasta 16:00, después cena (`totemMealAt` en `menuCore.js`); nadie puede forzar otra desde la tablet (el servidor ignora cualquier comida que mande el navegador). Fuera de horario no imprime.
- Voucher: nombre, empresa, RUT, tipo, comida y fecha/hora en rollo de 80 mm. Para imprimir sin ventana, Chrome se abre con `--kiosk-printing` y la Epson como impresora predeterminada.
- Lógica: `api/shared/totemHandlers.js`. Pruebas: `node pruebas/_totem.test.js`.
