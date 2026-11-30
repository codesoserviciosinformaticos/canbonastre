# Seguridad del portal

Revisión completa realizada el 17/11/2026 sobre todo el código (portal, subdominios, panel, pagos).
Resultado de `npm audit`: 0 vulnerabilidades en dependencias (solo `express` y `ejs`).

## Medidas implementadas

### Cuentas y sesiones
- Contraseñas con **scrypt** (sal aleatoria por usuario). Mínimo 10 caracteres con letras y números en las altas nuevas.
- Sesiones guardadas en servidor; la cookie solo lleva un token aleatorio de 256 bits (en BD se guarda su hash SHA-256).
- Cookies `HttpOnly`, `SameSite=Lax` y `Secure` en producción, compartidas solo en `.canbonastre.org`.
- **Anti fijación de sesión**: al entrar se invalida la sesión anterior del navegador.
- Al cambiar la contraseña se cierran las sesiones en los demás dispositivos; al bloquear a alguien o cambiar su acceso, se cierran todas sus sesiones.
- Login con tiempo constante (hash ficticio si el email no existe) para no revelar qué emails están registrados.
- Límite de intentos por IP **y** por cuenta (frena ataques distribuidos), y en registro, firmas, sugerencias y altas de socio.

### Formularios y contenido
- Protección **CSRF** (token por navegador comparado en tiempo constante) en todos los formularios.
- Todo el contenido de los usuarios se escapa en las plantillas; el texto largo pasa por un convertidor seguro que solo genera párrafos y enlaces `http(s)`.
- Las URL que se configuran en Ajustes solo admiten `http(s)` (evita `javascript:`).
- Redirecciones tras login limitadas al propio dominio (sin redirección abierta).
- Exportaciones CSV protegidas contra inyección de fórmulas en Excel.

### Cabeceras HTTP
- `Content-Security-Policy`: solo scripts propios, `object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'none'`, y `form-action` limitado al dominio y a la pasarela de pago activa.
- `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy` y `HSTS` en producción.
- `Cache-Control: no-store` en todas las páginas con sesión y en el panel.
- En producción solo se atienden peticiones para el dominio propio (cabeceras `Host` ajenas se redirigen).

### Permisos
- Roles por apartado (Votaciones, Sugerencias, Firmas, Espacios, Vecinos, Socios, Ajustes, Actividad), comprobados **en el servidor** en cada petición, no solo ocultando el menú.
- Solo los administradores crean roles y asignan accesos (nadie puede ampliarse permisos). Siempre debe quedar un administrador activo y nadie puede quitarse su propio rol.
- Todas las acciones de la junta (incluidas las exportaciones de datos) quedan en el registro de actividad.

### Votaciones
- **Voto secreto por diseño**: se guarda quién ha participado y un contador por opción, sin ninguna relación entre persona y opción.
- Un voto por cuenta (restricción única en BD + transacción) y **una cuenta por DNI/NIE** (índice único), lo que impide votar dos veces con cuentas distintas.

### Pagos y tarjetas
- El portal **nunca recibe ni guarda números de tarjeta ni CVV**: el socio los introduce en la página de la pasarela (PCI DSS). Solo se guardan la marca, los 4 últimos dígitos, la caducidad y la referencia del token.
- Importes calculados siempre en el servidor (nunca se confía en el navegador).
- Cobros idempotentes: si la pasarela repite una notificación, no se cobra dos veces (`UNIQUE(provider, provider_ref)`).
- Los webhooks reciben el cuerpo original para que cada pasarela **verifique la firma** antes de actuar (obligatorio al implementarla).
- La pasarela simulada solo existe en local o con `PAYMENTS_ALLOW_TEST=1`; sus enlaces de pago son de un solo uso, caducan en 30 minutos y solo sirven al titular.
- Las claves de las pasarelas van en `.env`, nunca en la base de datos ni en el repositorio.
- Se guarda la prueba del consentimiento de cobro recurrente (texto literal aceptado, fecha y huella de IP).

### Privacidad
- Las IP no se guardan: solo un hash con secreto para detectar abusos.
- El DNI nunca se muestra en páginas públicas; la lista pública de firmantes es opcional y solo con nombre e inicial.

## Recomendaciones pendientes (antes o después de publicar)
1. **Cambiar la contraseña de tu usuario administrador** al entrar por primera vez: se compartió por chat.
2. **Doble factor (2FA)** para administradores y roles con acceso a Vecinos/Socios.
3. **Verificación de email** y recuperación de contraseña por correo (requiere SMTP).
4. **Copias de seguridad cifradas** y diarias de `data/portal.db`, guardadas fuera del servidor; cifrado de disco en el servidor (contiene DNI).
5. Ejecutar el servicio con un usuario sin privilegios (ver `deploy/portal-canbonastre.service`) y mantener Node.js actualizado.
6. Revisar periódicamente el registro de actividad y las cuentas con acceso al panel.
7. Al conectar Stripe o Redsys: verificar siempre la firma del webhook y probar en modo test antes de pasar a real.

## Pasarelas de pago

- Credenciales cifradas con AES-256-GCM; clave fuera de la base de datos (`PAYMENTS_KEY` o `DATA_DIR/.payments.key`). Solo administradores las editan; nunca se registran en la actividad ni se vuelven a mostrar.
- Webhooks de Stripe: firma HMAC-SHA256 verificada en tiempo constante con tolerancia de 5 minutos, antes de procesar nada. Avisos idempotentes (UNIQUE provider + referencia).
- Notificaciones de Redsys: firma HMAC_SHA256_V1 verificada; se comprueban importe, comercio y nº de pedido propio antes de activar al socio.
- Nunca se reciben números de tarjeta: el pago se hace en la página de la pasarela; solo se guardan marca, últimas 4 cifras, caducidad y el token/ID de la pasarela.
- La página de paso a Redsys tiene su propia CSP que solo permite enviar el formulario al dominio de Redsys.
