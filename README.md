# Portal vecinal · AAVV Can Bonastre

Portal de participación con **subdominios gestionables desde el panel**. Cada espacio es un subdominio de `canbonastre.org`:

| Ejemplo | Tipo | Qué hacen los vecinos |
|---|---|---|
| `firmas.canbonastre.org` | Recogida de firmas | Firmar peticiones (con o sin cuenta; DNI y dirección opcionales por petición) |
| `votos.canbonastre.org` | Votaciones | Votar con su cuenta validada, **voto secreto**, una vez por consulta |
| `sugerencias.canbonastre.org` | Buzón de sugerencias | Enviar propuestas (anónimas o con cuenta) y leer la respuesta de la junta |
| `vecinos.canbonastre.org` | Registro de vecinos (gratuito, sin cuota ni pago) | Crear su cuenta con dirección, DNI/NIE, personas en la vivienda y referencia catastral (opcional) |
| `socios.canbonastre.org` | Alta de socios | Hacerse socio/a, pagar la cuota anual (25 €) con renovación automática y cancelarla cuando quieran |

El portal central (`portal.canbonastre.org`) tiene la portada, el registro/login de vecinos, «Mi cuenta» y el **panel de la junta** en `/admin`.
Un solo login sirve para todos los subdominios (cookie en `.canbonastre.org`).

## Qué puede hacer la junta (panel `/admin`)

- **Dashboard con menú lateral**: Escritorio, y apartados **Votaciones**, **Sugerencias** y **Firmas** que reúnen lo de todos los subdominios: tabla de cada uno, tabla de resultados de las votaciones, bandeja de sugerencias, crear nuevas y exportar a CSV (resultados de todas las votaciones, todas las firmas, todas las sugerencias).
- **Espacios y subdominios**: crear, editar, publicar/archivar o borrar. Al crear uno eliges el subdominio, el tipo, el color y si es público o solo para vecinos validados. Los espacios en *borrador* solo los ve la junta.
- **Peticiones / votaciones / buzones** dentro de cada espacio, con fechas de apertura y cierre automáticas.
- **Ver los datos de los vecinos** de cada elemento y **descargarlos en CSV** (abre directamente en Excel):
  - firmas: nombre, email, DNI/NIE, dirección, comentario; se pueden anular firmas;
  - votaciones: resultados, participación sobre el censo y quién ha votado (nunca qué ha votado);
  - sugerencias: filtrar por estado, responder (el vecino lo ve en su cuenta) y archivar.
- **Vecinos**: validar registros pendientes, dar de alta a mano (genera contraseña provisional), restablecer contraseñas, bloquear, notas internas, exportar CSV.
- **Roles**: *admin* (todo), *gestor* (espacios, datos y vecinos; no ajustes ni roles), *vecino*.
- **Ajustes**: nombre, contacto, validación automática o manual de vecinos, texto de privacidad (RGPD).
- **Registro de actividad** de todo lo que hace la junta (incluidas las exportaciones de datos).

## Socios, cuotas y pagos

- La cuota (por defecto 25 €/año), la pasarela y quién puede votar se configuran en **Ajustes**.
- Antes de pagar se informa de forma destacada de que **se cobrará anualmente de forma automática en la tarjeta**, y se guarda el texto aceptado como prueba.
- Las pasarelas son módulos intercambiables en `src/payments/`: *manual* (efectivo/transferencia, la junta registra el pago), *simulada* (pruebas) y *Stripe* / *Redsys* preparadas para conectar (cada fichero explica los pasos).
- El portal nunca guarda números de tarjeta.

## Roles y accesos

En **Ajustes → Roles y accesos** los administradores crean roles con acceso a apartados concretos (Votaciones, Sugerencias, Firmas, Espacios, Vecinos, Socios, Ajustes, Actividad) y se los asignan a vecinos por su email.

Ver también [SECURITY.md](SECURITY.md) (auditoría de seguridad) y [LEGAL.md](LEGAL.md) (notas de protección de datos).

## Probar en local

Requiere Node.js 22.13 o superior (usa el SQLite integrado de Node: sin base de datos que instalar).

```bash
npm install
cp .env.example .env      # y pon BASE_DOMAIN=localhost
npm run seed-demo         # opcional: espacios y vecinos de ejemplo
npm start
```

- Portal: http://portal.localhost:3000 · Panel: http://portal.localhost:3000/admin
- Espacios: http://votos.localhost:3000, http://firmas.localhost:3000…
  (los navegadores resuelven `*.localhost` solos; en local cada subdominio pide login aparte).
- El primer administrador se crea con `ADMIN_EMAIL` / `ADMIN_PASSWORD` del `.env`.

## Instalar en un servidor nuevo con los datos actuales

El portal funciona en **un solo dominio con rutas absolutas** (`/admin`, `/web/…`, `/s/<espacio>`), así que el mismo código vale para `new.canbonastre.org` hoy y para `canbonastre.org` mañana.

1. **En el servidor actual**, empaqueta los datos (base de datos, imágenes subidas, justificantes y fotos):
   ```bash
   npm run exportar-datos
   ```
   Crea `data/exportar/datos-AAAAMMDD-HHMM.tar.gz`. Contiene datos personales: cópialo por SFTP/scp, **nunca** a GitHub.
2. **En el servidor nuevo**:
   ```bash
   git clone https://github.com/codesoserviciosinformaticos/canbonastre.git && cd canbonastre
   npm install --omit=dev
   npm run instalar -- --dominio=new.canbonastre.org --datos=/ruta/datos-AAAAMMDD-HHMM.tar.gz
   npm start
   ```
   El instalador escribe `.env`, carga los datos y apunta la dirección de los correos. Los administradores entran con su contraseña de siempre. Sin `--datos` crea una base de datos vacía y pide el correo del primer administrador.
3. **Proxy HTTPS** (Caddy):
   ```
   new.canbonastre.org {
       encode zstd gzip
       reverse_proxy 127.0.0.1:3000
   }
   ```

**Pasar a canbonastre.org:** `npm run instalar -- --dominio=canbonastre.org` (sin `--datos`, conserva la base de datos) y cambia el nombre en el Caddyfile.

No hace falta servidor de base de datos: es SQLite, un archivo en `data/portal.db`.

### En un hosting con PHP (sin acceso por consola)

El portal sigue siendo Node, pero `index.php` hace de puente: arranca el portal si está parado y le pasa cada visita. **El hosting tiene que tener Node.js 22.13 o superior** (muchos paneles lo ofrecen como «Node.js» o «Selector de Node.js»); `instalar.php` lo comprueba.

1. Sube todo el contenido del repositorio a la carpeta web del subdominio (por FTP o desde el panel).
2. Copia `php-config.example.php` como `php-config.php` y pon una clave de al menos 12 caracteres.
3. Sube por FTP el `datos-….tar.gz` de `npm run exportar-datos` a la carpeta `importar/` (o súbelo desde el formulario si pesa poco).
4. Abre `https://new.canbonastre.org/instalar.php`, entra con la clave y pulsa, por orden, **Instalar dependencias** y **Guardar y arrancar**.
5. Opcional, pero recomendable: una tarea cron cada 5 minutos con `php /ruta/instalar.php vigilar` para que se levante solo si el hosting lo para.

El `.htaccess` manda todas las visitas a `index.php` y bloquea `data/`, `.env`, `importar/` y el código.

## Puesta en producción

### 1. Servidor
Un VPS pequeño (1 GB RAM sobra) con Node.js 22+. Copia el proyecto a `/opt/portal-canbonastre` y:

```bash
npm install --omit=dev
cp .env.example .env   # BASE_DOMAIN=canbonastre.org, contraseña de admin…
sudo cp deploy/portal-canbonastre.service /etc/systemd/system/
sudo systemctl enable --now portal-canbonastre
```

### 2. DNS (una sola vez)
En el proveedor del dominio, crea un registro comodín apuntando al VPS:

```
*.canbonastre.org.   A   <IP del VPS>
```

La web actual (`canbonastre.org` y `www`) y el correo (`mail`, MX…) **no se tocan**: los registros explícitos tienen prioridad sobre el comodín. A partir de aquí, **cada subdominio que crees en el panel funciona al instante**, sin volver a tocar el DNS.

### 3. HTTPS
- **Caddy (recomendado)**: `deploy/Caddyfile`. Emite el certificado de cada subdominio automáticamente la primera vez que alguien entra, preguntando antes al portal si ese espacio existe.
- **nginx**: `deploy/nginx.conf` con un certificado comodín `*.canbonastre.org` (requiere validación DNS en Let's Encrypt).

### Sin DNS comodín
Si de momento no puedes crear el comodín, pon `USE_SUBDOMAINS=0`: los espacios funcionan como `portal.canbonastre.org/s/votos`. Esa ruta funciona siempre, también con subdominios activados.

### Copias de seguridad
Todos los datos están en `data/portal.db`. Copia diaria recomendada:

```bash
sqlite3 /opt/portal-canbonastre/data/portal.db ".backup '/backups/portal-$(date +%F).db'"
```

## Seguridad y privacidad
- Contraseñas con scrypt; sesiones en servidor con cookie `HttpOnly`/`Secure`/`SameSite`; protección CSRF en todos los formularios; límites de intentos de login, registro, firmas y sugerencias.
- Voto secreto: se guarda *que* un vecino ha votado (para impedir duplicados) y los totales por opción, sin ningún vínculo entre persona y opción.
- Las IP no se guardan: solo un hash para detectar abusos.
- Casilla de consentimiento RGPD en todos los formularios con datos personales; los vecinos pueden editar o borrar su cuenta.

## Estructura

```
src/server.js        arranque, cabeceras, resolución subdominio → espacio
src/routes/auth.js   entrar / registro / salir (en todos los hosts)
src/routes/portal.js portada, Mi cuenta, modo ruta /s/<slug>
src/routes/space.js  páginas públicas de cada espacio (firmar, votar, sugerir)
src/routes/admin.js  panel de la junta
src/db.js            esquema SQLite y ajustes
views/               plantillas EJS · public/ CSS y JS
deploy/              Caddy, nginx y systemd
```

## Ideas para siguientes fases
- Envío de emails (confirmación de firma, recuperación de contraseña, aviso de respuesta) con SMTP.
- Importar el censo de socios desde CSV para validar vecinos automáticamente.
- Nuevos tipos de espacio (encuestas con varias preguntas, inscripciones a actividades, incidencias con mapa).
- Traducción al catalán.

## Web de la asociación integrada

El portal incluye la web de la asociación (contenido importado de canbonastre.org):

- **Menú superior** con las secciones (La asociación, Entidades, Servicios, Colaboradores…) y el desplegable
  **«Acciones vecinos Can Bonastre»** con Inicio del portal, Votaciones, Firmas y Sugerencias.
- Cuenta (Entrar / Panel / usuario / Salir) en la barra superior.
- Botón **«Versión anterior»** para volver al portal vecinal sin la web, y **«Ver con la web incluida»** para volver.
  La versión por defecto se elige en *Panel → Web y secciones → Opciones*.
- *Panel → Web y secciones*: crear, editar, ordenar, ocultar y borrar secciones; editor con vista previa, subida de imágenes
  (se guardan en `DATA_DIR/uploads`, servidas en `/media/`), carrusel y destacado de la portada, y logotipos de colaboradores.
  Permiso de rol: «Web y secciones». El HTML se sanea en el servidor (`src/html.js`).
- Los enlaces «Hazte socio» llevan al alta de socios del portal (`/hazte-socio`).
- `npm run import-web` vuelve a descargar el contenido a `src/web-seed.json` (solo se carga si no hay secciones en la base de datos).

## Pasarelas de pago (Ajustes → Pasarelas de pago)

Solo administradores. Se pueden añadir varias y elegir con cuál se cobran las altas nuevas:

- **Redsys / TPV del banco** (BBVA, CaixaBank, Santander, Sabadell…): código de comercio (FUC), terminal y clave SHA-256.
  Alta con 3-D Secure en la página del banco guardando la tarjeta (COF); renovación anual automática desde el servidor
  como pago MIT por la API REST. El banco debe activar el **pago por referencia / COF** en el TPV.
  Avisos de pago en `/pagos/webhook/gw/<id>` (Redsys los envía solo; debe ser accesible por https en el puerto 443).
- **Stripe**: clave secreta (sk_…) y secreto del webhook (whsec_…). Suscripción anual con Stripe Billing; el panel
  muestra la URL del webhook y los eventos que hay que marcar en Stripe.
- Botón **Comprobar conexión** contra la API real de cada pasarela (entorno de pruebas o real).
- Las credenciales se guardan **cifradas (AES-256-GCM)**. La clave de cifrado va en `PAYMENTS_KEY` del `.env`
  o, si no, en `DATA_DIR/.payments.key` (fuera de la base de datos). Las claves secretas no se vuelven a mostrar.
- Los socios siguen renovándose con la pasarela con la que se dieron de alta; una pasarela con socios no se puede borrar.
