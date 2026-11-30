# Notas legales sobre los datos que pide el portal

> Orientación técnica, no asesoramiento jurídico. Conviene que la junta lo revise con un profesional de protección de datos.

Responsable del tratamiento: **Associació de Veïns Can Bonastre**, NIF **G62453774**, Carrer de la Associació, 12 (Urb. Can Bonastre), 08784 Piera (Barcelona).

## ¿Hay algún dato con contraindicación legal?

Ninguno de los datos pedidos está prohibido, pero todos deben cumplir el principio de **minimización** (art. 5.1.c RGPD): pedir solo lo necesario para una finalidad concreta y explicada.

| Dato | Valoración | Qué hemos hecho |
|---|---|---|
| **Dirección** (obligatoria) | Adecuado: es la forma de saber que la persona vive en el barrio. | Obligatoria, con su finalidad explicada en el formulario. |
| **DNI/NIE** (obligatorio) | Admisible si se justifica: identificar a cada persona y garantizar **un voto por persona**. La AEPD recuerda que no debe pedirse por costumbre y **no debe publicarse nunca** (disp. adic. 7ª LOPDGDD). Es obligatorio de facto para los socios por las obligaciones contables. | Se usa para impedir cuentas duplicadas (índice único), nunca se muestra en público y solo lo ve la junta con permiso de Vecinos o Socios. |
| **Referencia catastral** (opcional) | Es un dato personal cuando se asocia a una persona. Al ser opcional y con finalidad clara (validar la vivienda) es admisible. **Si la junta no la va a usar, mejor no pedirla.** | Opcional, con explicación de para qué sirve. |
| **Número de personas en la vivienda** | Admisible: no identifica a las demás personas y no es un dato sensible. Hay que tener clara la finalidad (representatividad de la asociación, estadísticas, convocatorias). Pedir **nombres o edades** de los convivientes sí sería excesivo. | Solo el número, con el aviso «sin datos de las demás personas». |
| **Edad** | Por debajo de 14 años hace falta el consentimiento de padres o tutores (art. 7 LOPDGDD). Para pagar la cuota y obligarse con la asociación, mayoría de edad. | Casilla de «tengo al menos 14 años» en el registro y de mayoría de edad en el alta de socio. |
| **Ubicación de la vivienda (mapa)** | Es un dato personal al ir unida a la persona. Admisible para la gestión interna (ver dónde están los socios, planificar repartos o campañas) si **solo lo ve la junta** y se informa. No debe publicarse un mapa con viviendas identificables. | Solo en el panel (permisos de Vecinos o Socios). Para calcularla se envía únicamente la dirección o la referencia catastral, sin nombre, a CartoCiudad (IGN) y Catastro, ambos de la Administración española. |
| **Tarjeta bancaria** | La asociación no debe almacenarla (PCI DSS). | Solo la pasarela la guarda; el portal guarda marca y 4 últimos dígitos. |

## Cobro anual automático (socios)
- Antes de pagar se informa de forma destacada del **importe, la periodicidad anual, el cobro automático en la misma tarjeta, la fecha del siguiente cobro y cómo cancelarlo**, y se pide una casilla de autorización expresa (no marcada por defecto).
- Se guarda el **texto literal aceptado**, la fecha y una huella de la IP como prueba.
- El primer pago se autentica con el banco (SCA, PSD2); los siguientes son cobros iniciados por el comercio (MIT) amparados en esa autorización.
- La cancelación es posible en cualquier momento desde socios.canbonastre.org y surte efecto al final del periodo pagado.
- Si se sube la cuota, hay que **avisar a los socios con antelación** antes de cobrar el nuevo importe.

## Obligaciones de la asociación (fuera del software)
1. **Registro de actividades de tratamiento** (art. 30 RGPD) con: vecinos, socios y cuotas, votaciones, firmas y sugerencias.
2. **Contrato de encargado del tratamiento** (art. 28 RGPD) con el proveedor de alojamiento (server4.codeso.es) y con la pasarela de pago.
3. Atender los derechos de los interesados en un mes; indicar un **email de contacto** en Ajustes (aparece en la política de privacidad).
4. Definir **plazos de conservación** reales y borrar o bloquear los datos al cumplirse (la política propone unos por defecto).
5. Notificar a la AEPD en 72 h si hubiera una brecha de seguridad que afecte a datos personales.
6. Completar en Ajustes el **número de inscripción** en el Registro de Asociaciones (aparece en el aviso legal, art. 10 LSSI).

## Normativa
RGPD (UE) 2016/679 · LO 3/2018 (LOPDGDD) · Ley 34/2002 (LSSI-CE) · LO 1/2002 del Derecho de Asociación · Ley 4/2008, Libro tercero del Código civil de Cataluña · RDL 19/2018 de servicios de pago (PSD2).


## Recogidas de firmas con validez ante la administración

Cada recogida tiene una **modalidad** (Panel → Firmas → editar la petición):

| Modalidad | Base legal | Datos que se piden | Firma |
|---|---|---|---|
| Apoyo vecinal | La asociación presenta la petición en su nombre | Nombre y email (DNI/dirección opcionales) | En el portal |
| Petición colectiva | Art. 29 CE y Ley Orgánica 4/2001, art. 4 | Nombre y apellidos, DNI/NIE, nacionalidad, domicilio para notificaciones | El escrito colectivo debe ir firmado por todos: se imprimen los pliegos para firma manuscrita (o se presenta con firma electrónica que acredite la autenticidad) |
| Iniciativa o consulta ciudadana | Art. 70 bis.2 Ley 7/1985; Ley catalana 10/2014; reglamento municipal | Lo anterior + fecha de nacimiento (edad mínima 18, o 16 en consultas) + declaración responsable de empadronamiento | Obligatoria en el pliego (o firma electrónica cualificada). La del portal es una pre-adhesión |

Requisitos de número de firmas (comprobar siempre con el Ayuntamiento antes de empezar):
- Iniciativa ciudadana municipal (art. 70 bis.2 LRBRL): en municipios de 5.001 a 20.000 habitantes, el 15 % de los vecinos con derecho de sufragio activo municipal.
- Consulta ciudadana en Piera (municipio de 1.001 a 20.000 habitantes): el 10 % de las personas llamadas a participar, con un mínimo de 150 firmas, recogidas en 60 días; no puede promoverse en los 6 meses anteriores a elecciones locales.
- Iniciativa legislativa popular ante el Parlament (Ley 1/2006): 50.000 firmas autenticadas de personas de 16 años o más empadronadas en Cataluña. Queda fuera del alcance del portal: requiere fedatarios y el procedimiento oficial del Parlament.

Herramientas del panel: pliegos de firma imprimibles (con las pre-adhesiones rellenadas y filas en blanco, y la información de protección de datos al pie), registro de quién ha firmado a mano, certificado de la recogida con huella SHA-256 y firma de secretaría y presidencia, y CSV.

Conservación: cada recogida fija el plazo (3, 6, 12 o 24 meses desde el cierre). Al vencer, una tarea automática anonimiza las firmas y solo queda el recuento (art. 5.1.e RGPD, limitación del plazo de conservación).

Límites: el portal no puede garantizar por sí solo que la persona que firma online es quien dice ser (no hay firma electrónica cualificada). Por eso, en peticiones e iniciativas formales, la firma válida es la manuscrita en el pliego o la firma electrónica de cada persona.
