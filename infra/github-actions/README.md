# Publicacion del frontend

El workflow `Publicar frontend en AWS` sustituye la publicacion antigua de GitHub
Pages. Solo se inicia manualmente desde `main`. No modifica backend, DNS, Firebase,
SES, permisos del bucket ni la configuracion de CloudFront.

## Configuracion de AWS, una sola vez

Usar exclusivamente la cuenta Caribbean Goods `932727319847`.

1. En IAM > Identity providers, comprobar si existe el proveedor OIDC
   `token.actions.githubusercontent.com`. Si no existe, agregar un proveedor
   OpenID Connect con URL `https://token.actions.githubusercontent.com` y audiencia
   `sts.amazonaws.com`.
2. Crear un rol con politica de confianza personalizada usando `trust-policy.json`.
   Nombre exacto: `GitHubActionsCaribbeanGoodsFrontend` (sin ruta personalizada).
3. Agregar al rol una politica inline con el contenido de `permissions.json`.
   Nombre sugerido: `PublishCaribbeanGoodsFrontend`.
4. No agregar AdministratorAccess, AmazonS3FullAccess ni otras politicas. No crear
   usuario, access keys, contrasena, permisos EC2, Route 53, SES u otros buckets.

La confianza admite los dos formatos oficiales del subject OIDC de este mismo
repositorio y la rama `main`. No autoriza forks, pull requests ni otras ramas.
El rol esperado por el workflow es:

```text
arn:aws:iam::932727319847:role/GitHubActionsCaribbeanGoodsFrontend
```

No hace falta guardar credenciales permanentes en GitHub. El workflow usa la
configuracion publica VITE ya existente en `.env` y habilita explicitamente las
fotos de ordenes, igual que la compilacion local actual. Nunca colocar secretos
de servidor en variables VITE: sus valores terminan en el navegador.

## Primera comprobacion y publicacion

1. Incorporar estos cambios al repositorio y a su rama principal. Hacer push no
   publica automaticamente. El archivo debe estar en `main` para mostrar el boton.
2. Abrir GitHub > Actions > Publicar frontend en AWS > Run workflow.
3. Seleccionar `main` y dejar `Publicar en produccion` desmarcado. Este modo solo
   instala dependencias, ejecuta pruebas y verifica la compilacion. No accede a AWS.
4. Revisar el resultado. Tras configurar el rol, repetir marcando `Publicar en
   produccion` para realizar la primera publicacion real.
5. Confirmar login, datos y el flujo que haya cambiado. Las comprobaciones HTTP
   del workflow no hacen ordenes reales ni prueban los correos automaticamente.

La compilacion no tiene permiso para solicitar tokens OIDC. Solo el job separado
de publicacion puede solicitarlos, y solo se ejecuta al marcar la casilla. El build
se transfiere como artefacto de GitHub con retencion de un dia; el modo de prueba
no crea ese artefacto. Revisar tambien la cuota de almacenamiento de Actions.

La publicacion sube assets primero, otros archivos despues e `index.html` al final.
No elimina archivos anteriores, no hace publico el bucket y no ejecuta cambios
de infraestructura. Espera la invalidacion `/*` y compara el HTML publicado con
el build para ambos dominios y sus rutas principales. Dos ejecuciones no publican
simultaneamente ni se interrumpe automaticamente una publicacion en curso.

Una publicacion S3 no es una transaccion atomica. Si falla despues de publicar
`index.html`, puede ser necesario completar la invalidacion o restaurar una version
anterior. Un fallo en la comprobacion final no revierte los archivos por si solo.

## Recuperacion

Conservar el build anterior hasta comprobar una actualizacion. Si es necesario,
volver a subir ese build siguiendo el mismo orden y crear una invalidacion `/*`.
No vaciar el bucket: clientes con una version anterior abierta pueden seguir
necesitando los assets anteriores. Los archivos retenidos tambien ocupan espacio
S3 y deben limpiarse con un procedimiento separado, no durante la publicacion.

El workflow sigue en modo manual. Activar `push` a `main` requiere una decision
posterior, despues de una publicacion real verificada. El repositorio es publico
y utiliza un runner estandar de GitHub; revisar el presupuesto si cambian la
visibilidad, el plan o el tipo de runner. Las solicitudes normales de S3 siguen
sujetas a su facturacion; OIDC no cambia el plan CloudFront ni contrata extras.

## Referencias

- https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-aws
- https://docs.aws.amazon.com/cli/latest/reference/s3/sync.html
- https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/Invalidation_Requests.html
