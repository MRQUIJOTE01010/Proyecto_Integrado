# SICA Móvil · Asistencia con la huella del celular

Aplicación web: el estudiante marca su asistencia con el sensor de huella de su propio celular. No necesita ningún equipo físico.

## 1. Cómo funciona
1. **Una sola vez:** el estudiante inicia sesión con su matrícula y pulsa **Mi huella > Registrar huella**. El celular le pide su huella y crea una «llave de acceso» (estándar WebAuthn/passkeys).
2. **En clase:** el docente abre el pase de lista y muestra en el aula un **código de 6 dígitos que cambia cada 30 segundos**.
3. El estudiante escribe el código y pulsa **Marcar con mi huella**. El celular verifica su huella.
4. El servidor valida: huella de esa cuenta, estudiante inscrito, clase abierta en su horario, código vigente y sin asistencia duplicada. Luego registra **Presente** o **Tardanza** (más de 10 minutos).

La huella **nunca sale del celular**: el servidor solo guarda una llave pública. El código rotativo evita que un compañero marque desde fuera del aula.

## 2. Qué debe instalar (en la PC que será el servidor)
| Programa | Dónde | Para qué |
|---|---|---|
| **Node.js LTS** | nodejs.org (instalador de Windows, opciones por defecto) | Ejecutar el servidor |
| **ngrok** | ngrok.com/download (cree una cuenta gratis) | Dar una dirección **https** al servidor para que los celulares puedan usar la huella |
| Visual Studio Code (opcional) | code.visualstudio.com | Ver y editar el código |
| DB Browser for SQLite (opcional) | sqlitebrowser.org | Ver la base de datos `sica.db` |

**En los celulares no se instala nada:** se abre la dirección en el navegador.
- Android 9 o superior con **Chrome**, con huella registrada y bloqueo de pantalla activo.
- iPhone con iOS 16 o superior con **Safari**, con Touch ID o Face ID activo.

## 3. Por qué hace falta https
Los navegadores solo permiten la huella en conexiones seguras. Con `http://192.168.x.x` **no funciona** en los celulares. Por eso se usa ngrok (gratis) o, en producción, un servidor con dominio y certificado.

## 4. Puesta en marcha
**Paso 1. Servidor**
```
cd sica-movil\server
npm install
```
**Paso 2. Dirección https con ngrok**
1. En su cuenta de ngrok copie su *authtoken* y ejecute: `ngrok config add-authtoken SU_TOKEN`
2. En el panel de ngrok reserve su **dominio gratuito fijo** (por ejemplo `sica-demo.ngrok-free.app`).
3. En una ventana de PowerShell: `ngrok http --url=sica-demo.ngrok-free.app 3000` (en versiones anteriores use `--domain=`). Déjela abierta.

**Paso 3. Arrancar SICA con ese dominio** (otra ventana de PowerShell, dentro de `server`)
```
$env:RP_ID="sica-demo.ngrok-free.app"
$env:ORIGIN="https://sica-demo.ngrok-free.app"
npm start
```
Importante: el dominio debe ser **siempre el mismo**. Si cambia, las huellas ya registradas dejan de servir y hay que registrarlas otra vez. Por eso se usa el dominio fijo.

**Paso 4. En el celular** abra `https://sica-demo.ngrok-free.app`. La primera vez ngrok muestra una advertencia: pulse *Visit Site*. Para tenerla como app: menú del navegador > **Agregar a pantalla de inicio**.

## 5. Probar en la PC sin celular
Con `npm start` (sin variables) abra `http://localhost:3000`. En `localhost` la huella funciona con **Windows Hello** (si su PC tiene huella o PIN). Para probar fuera de horario de clases use:
```
$env:SIMULAR="1 08:05"; npm start
```
(simula lunes 08:05; solo para pruebas).

## 6. Cuentas de prueba
| Usuario | Contraseña | Rol |
|---|---|---|
| admin | admin123 | Administrador |
| docente | docente123 | Docente (Análisis de Diseño) |
| docente2 | docente123 | Docente (Programación II y Redes) |
| coord | coord123 | Coordinador |
| secretaria | sec123 | Administrativo |
| LR-2024-01001 a 01006 | est123 | Estudiantes |

Cambie estas contraseñas antes de usarlo con datos reales (pestaña **Mi huella** > Cambiar contraseña).

## 7. Recorrido de demostración
1. Estudiante `LR-2024-01001`: **Mi huella > Registrar huella**.
2. Docente `docente`: **Pase de lista > Abrir clase**. Aparece el código grande.
3. Estudiante: **Marcar**, escribe el código, **Marcar con mi huella**. Resultado: «Presente: Análisis de Diseño».
4. El docente ve en vivo quién marcó. Administrador y coordinador consultan **Reportes**.

## 8. Requisitos del proyecto y dónde se cumplen
| Requisito | Dónde |
|---|---|
| RF-01 Identificar por huella | WebAuthn: huella verificada por el celular |
| RF-02 Validar asignatura, aula y horario | La clase solo se abre en su día y hora; el estudiante debe estar inscrito |
| RF-03 Registro automático | Tabla `asistencia` (fecha, hora, matrícula, asignatura, método) |
| RF-04 Rechazar y explicar el motivo | Mensajes en pantalla y bitácora (código vencido, no inscrito, duplicado, huella inválida) |
| RF-05 Excusas e incidencias | Pestaña Incidencias (aprobar o rechazar) |
| RF-06 Reportes | Pestaña Reportes por asignatura y por carrera, con descarga CSV |
| RNF Seguridad | bcrypt, roles, huella solo en el celular, llave pública en el servidor |
| RNF Disponibilidad | Respaldo automático cada 6 horas y descarga desde Sistema |
| RNF Usabilidad | App para celular, instalable en pantalla de inicio |

## 9. Problemas frecuentes
| Síntoma | Causa | Solución |
|---|---|---|
| «Este navegador o esta dirección no permite usar la huella» | Se abrió con http o IP | Use la dirección https de ngrok |
| «Huella no reconocida» al entrar | No se registró en este dominio | Entre con contraseña y registre la huella en **Mi huella** |
| Ya registrada pero deja de funcionar | Cambió el dominio (`RP_ID`) | Use el dominio fijo de ngrok y vuelva a registrar |
| «Código incorrecto o vencido» | Pasaron más de 30–60 s | Escriba el código actual que muestra el docente |
| «Fuera de horario» al abrir clase | Día u hora no coinciden | Revise la asignatura o use `SIMULAR` para pruebas |
| El botón de huella no abre nada | El celular no tiene huella o bloqueo de pantalla | Active el bloqueo y registre una huella en Ajustes del celular |
| `npm install` falla | Falta compilador para better-sqlite3 | Instale Node.js LTS y reintente; si persiste, instale *Build Tools for Visual Studio* |

## 10. Límites que debe conocer
- La app exige «verificación del usuario», pero el celular puede aceptar su **PIN** en vez de la huella. No es posible obligar a la huella desde la web.
- Un estudiante podría prestar su celular desbloqueado y a un amigo que esté en el aula. El código rotativo evita marcar desde fuera, pero no esto; el docente puede revisar la lista en vivo.
- No se verifica la ubicación (GPS) por privacidad.
- Las sesiones se guardan en memoria: si reinicia el servidor, deben iniciar sesión de nuevo (las huellas registradas se conservan).
- ngrok gratuito sirve para pruebas y sustentación. Para uso real, publique en un servidor con dominio propio y disco persistente (por ejemplo un VPS o un servicio como Render con disco), y guarde copias del archivo `sica.db`.
- No hay límite de intentos de contraseña ni envío de correos para recuperar contraseñas.
