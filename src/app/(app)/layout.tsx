import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import { leerSesion } from "@/lib/auth/leer-sesion";
import { getSessionOrNull } from "@/lib/auth/session";
import { normalizeThemePreference, THEME_COOKIE } from "@/lib/theme";
import { getBranding } from "@/server/branding";
import { AppShell } from "@/components/app-shell";
import { SessionKeepalive } from "@/components/session-keepalive";
import { resolveCommit } from "@/lib/version";
import { agendaEnabled } from "@/server/agenda/flag";
import { cotizadorEnabled } from "@/server/cotizador/flag";
import { avisoEsperandoDeCookie, ESPERANDO_COOKIE } from "@/lib/esperando";

export default async function AppLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const session = await getSessionOrNull();
  if (!session) redirect("/login");
  const branding = await getBranding(session.organizationId);
  const authSession = await leerSesion(await headers());
  const theme = normalizeThemePreference(
    (await cookies()).get(THEME_COOKIE)?.value
  );
  // 077 — Qué ve esta persona de «Esperando» (cintillo, aviso, sonido) se
  // resuelve aquí para que el primer pintado ya lo sepa. Vive en su cookie,
  // como la apariencia; sin ella, lo de siempre: cintillo y aviso con sonido.
  const avisoEsperando = avisoEsperandoDeCookie((await cookies()).get(ESPERANDO_COOKIE)?.value);

  return (
    <AppShell
      branding={branding}
      userName={authSession?.user.name ?? "Usuario"}
      role={session.role}
      theme={theme}
      // Se resuelve aquí, en el servidor: el cliente no ve `SOURCE_COMMIT`.
      // Baja con su procedencia, para que la insignia no presente como
      // verificado un commit que no salió del build (#50).
      commit={resolveCommit()}
      // Qué módulos opcionales existen se decide en el servidor y baja por
      // prop, igual que los canales de la Bandeja. El nav es un componente de
      // cliente: no puede —ni debe— leer variables de entorno.
      agenda={agendaEnabled()}
      cotizador={cotizadorEnabled()}
      esperando={{ userId: session.userId, ...avisoEsperando }}
    >
      {/* 073 — La sesión la renueva el navegador: ver `leerSesion`. */}
      <SessionKeepalive />
      {children}
    </AppShell>
  );
}
