# Portal vecinal · AAVV Can Bonastre

Portal de participación con **subdominios gestionables desde el panel**. Cada espacio es un subdominio de `canbonastre.org`:

| Ejemplo | Tipo | Qué hacen los vecinos |
|---|---|---|
| `firmas.canbonastre.org` | Recogida de firmas | Firmar peticiones (con o sin cuenta; DNI y dirección opcionales por petición) |
| `votos.canbonastre.org` | Votaciones | Votar con su cuenta validada, **voto secreto**, una vez por consulta |
| `sugerencias.canbonastre.org` | Buzón de sugerencias | Enviar propuestas (anónimas o con cuenta) y leer la respuesta de la junta |

El portal central (`portal.canbonastre.org`) tiene la portada, el registro/login de vecinos, «Mi cuenta» y el **panel de la junta** en `/admin`.
Un solo login sirve para todos los subdominios (cookie en `.canbonastre.org`).

## Qué puede hacer la junta (panel `/admin`)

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
