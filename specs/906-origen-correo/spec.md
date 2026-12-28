# 906 — Origen «Correo»

> Módulo propio de David Caro (serie 900). Carril ligero. No se reporta a upstream.
> **Estado: en rama `feat/906-origen-correo`, sin publicar (28-dic-2026).**

## Para qué

Saber qué personas escriben por WhatsApp a raíz de una campaña de correo, de cuál, y
cuántas terminan en venta.

Un enlace `wa.me` no transporta UTM ni píxel: lo único que cruza del correo al chat es el
texto que el botón deja escrito. Ese texto es la señal.

## Cómo se detecta

El mensaje entrante debe decir **«vi su correo»**. Con eso, la campaña es, en este orden:

1. El código: `vi su correo (Ref: BOG-01)` → `BOG-01`. Un «Ref:» sin la frase NO cuenta:
   los clientes también mandan referencias de guías y pedidos.
2. La ciudad: `vi su correo desde Bogotá` → `Bogotá`. Lista cerrada (Barranquilla, Bogotá,
   Cali, Medellín): «vi su correo desde ayer» no puede crear la campaña «ayer».
3. Si no hay ninguna de las dos, `General` (así escribía el correo 1).

## Qué se guarda

Tabla `email_touch` (migración 0028, solo agrega): una fila por contacto y campaña, única,
así que un reintento de Meta no duplica. Si era lo primero que esa persona
escribía no se guarda: se deduce al leer por la hora de los mensajes, porque dos mensajes
seguidos se procesan a la vez y en cualquier orden.

La migración marca también los chats que ya existían. Las conversaciones del Laboratorio
no cuentan.

## Reglas

- **Origen:** lo capturado a mano manda; luego el anuncio que confirma Meta; luego
  «Correo», solo si su primer mensaje vino del correo. Un cliente antiguo que responde a
  una campaña no cambia de origen, pero sí cuenta en esa campaña.
- **Resultados → Por campaña de correo:** «conversaciones» son las personas que escribieron
  desde la campaña en el periodo; «prospectos», las que escribían por primera vez;
  «ventas», esos prospectos que hoy están en Ganado. La sección no aparece sin datos.
- **A mano:** la ficha del contacto en la bandeja deja elegir el origen. Hace falta para
  quien responde el correo o borra el texto antes de enviar.

## Degradación

Si falla el registro, el mensaje del cliente entra igual. No hay terceros ni variables
nuevas: Vocero no habla con Mailrelay.

## Límites

- El segundo botón del correo 1 («quiero la tarifa por rangos para mi ruta») no menciona el
  correo: quien lo usó queda sin identificar.
- Lo marcado a mano suma en «Por origen», no en una campaña concreta.
