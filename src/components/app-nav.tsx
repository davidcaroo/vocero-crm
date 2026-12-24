"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  alDesmontarBandeja,
  alPublicarLista,
  bandejaMontada,
  esperarLista,
  unaALaVez,
  type ConversacionDeLista,
} from "@/lib/lista-compartida";
import { limpiarBorradores } from "@/lib/borradores";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  AlertTriangle,
  CalendarDays,
  ChartColumn,
  Calculator,
  FlaskConical,
  Inbox,
  Kanban,
  LogOut,
  Settings,
  Sparkles,
  Users,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type { Branding } from "@/lib/branding";
import type { ThemePreference } from "@/lib/theme";
import { cn, initials } from "@/lib/utils";
import { signOut } from "@/lib/auth/client";
import { useEvents } from "@/components/use-events";
import { ThemeToggle } from "@/components/theme-toggle";
import { BotonActivarAvisos } from "@/components/activar-avisos";
import { BotonInstalar } from "@/components/pwa";
import {
  abrirConversacionDeAviso,
  debeSonar,
  guardarSonido,
  mostrarAvisoSistema,
  permisoAvisos,
  reproducirAviso,
  sonidoActivado,
  useDesbloquearAudio,
  useTituloNoLeidos,
} from "@/components/avisos-de-mensajes";
import {
  cuerpoAviso,
  debeAvisarSistema,
  urlDeConversacion,
} from "@/lib/avisos-sistema";
import { BrandLogo } from "@/components/brand-mark";
import {
  BUILD_COMMIT,
  UNVERIFIED_COMMIT_NOTE,
  versionLabel,
  versionTitle,
  type ResolvedCommit,
} from "@/lib/version";
import { RESPALDO_MS } from "@/lib/esperando";
import { publicarParaEsperando } from "@/components/esperando/estado";

type NavItem = {
  href: string;
  label: string;
  icon: typeof Inbox;
  badge?: boolean;
};

const NAV: NavItem[] = [
  { href: "/inbox", label: "Bandeja", icon: Inbox, badge: true },
  { href: "/pipeline", label: "Pipeline", icon: Kanban },
  { href: "/contacts", label: "Contactos", icon: Users },
  // 019 — Después de Contactos: primero se atiende y se organiza, luego se
  // mide. Antes de Agente y Laboratorio, que son configuración.
  { href: "/results", label: "Resultados", icon: ChartColumn },
  { href: "/agent", label: "Agente", icon: Sparkles },
  { href: "/lab", label: "Laboratorio", icon: FlaskConical },
];

/** 015 — "Citas" solo existe si esta instancia encendió la agenda. */
const AGENDA_ITEM: NavItem = {
  href: "/bookings",
  label: "Citas",
  icon: CalendarDays,
};

/** 905 — "Cotizador" solo existe si esta instancia lo encendió. */
const COTIZADOR_ITEM: NavItem = {
  href: "/cotizador",
  label: "Cotizador",
  icon: Calculator,
};

/**
 * Un renglón del menú, como el `side-item` del mockup de la landing: texto
 * semibold, esquinas de 9px y, activo, lavado del acento con tinta azul.
 * Exportado para la vista previa de Configuración → Marca, que pinta la barra.
 */
export function navItemClass(active: boolean) {
  return cn(
    "flex items-center gap-[10px] rounded-sm px-2.5 py-2.5 text-[13.5px] font-semibold transition-colors lg:py-2",
    // Acento sólido: dentro de `.nav-dark` es el calculado para fondo oscuro,
    // así que contrasta con la barra (≥ 3.5:1) sea cual sea el white-label.
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    active
      ? "bg-brand-tint text-brand-text"
      : "text-text-2 hover:bg-accent hover:text-foreground"
  );
}

export function AppNav({
  branding,
  userName,
  role,
  theme,
  commit,
  agenda = false,
  cotizador = false,
  open = false,
  onClose,
}: {
  branding: Branding;
  userName: string;
  role: string;
  theme: ThemePreference;
  /**
   * Commit resuelto en el servidor. Gana al de build porque puede venir de la
   * plataforma cuando quien construyó no lo pasó como build-arg — y en ese
   * caso llega con `verified: false`, y la insignia lo dice.
   */
  commit?: ResolvedCommit;
  /**
   * 015 — ¿hay agenda en esta instancia? Viene del servidor por prop y no se
   * deduce de los datos: una instancia con la agenda encendida pero sin citas
   * todavía debe ver la entrada igual.
   */
  agenda?: boolean;
  /** 905 — ¿hay cotizador en esta instancia? Viene del servidor por prop. */
  cotizador?: boolean;
  /** Solo aplica por debajo de `lg`: en escritorio el lateral es fijo. */
  open?: boolean;
  onClose?: () => void;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [unread, setUnread] = useState(0);
  // Chats con algo sin leer: el número que va en el título de la pestaña.
  const [chats, setChats] = useState(0);
  const [sonido, setSonido] = useState(true);

  const contar = useCallback((lista: ConversacionDeLista[]) => {
    setUnread(lista.reduce((a, c) => a + c.unreadCount, 0));
    setChats(lista.filter((c) => c.unreadCount > 0).length);
    // 077 — El cintillo y el aviso de «Esperando» cuentan sobre esta misma
    // lista: la de la Bandeja si está abierta, o la que pide el menú.
    publicarParaEsperando(lista);
  }, []);
  // 064: fuera de la Bandeja el menú pide su lista, juntando las ráfagas;
  // con la Bandeja abierta toma la que ella publica.
  const refetchUnread = useMemo(
    () =>
      unaALaVez(async (): Promise<ConversacionDeLista[] | null> => {
        const res = await fetch("/api/conversations").catch(() => null);
        if (!res?.ok) return null;
        const data = (await res.json()) as { conversations: ConversacionDeLista[] };
        contar(data.conversations);
        return data.conversations;
      }),
    [contar]
  );

  useEffect(() => {
    if (!bandejaMontada()) void refetchUnread();
    setSonido(sonidoActivado());
    const quitarLista = alPublicarLista(contar);
    // Al cerrar la Bandeja nadie publica: se pide para no quedar con un número viejo.
    const quitarDesmontar = alDesmontarBandeja(() => void refetchUnread());
    return () => {
      quitarLista();
      quitarDesmontar();
    };
  }, [contar, refetchUnread]);

  // 077 — Respaldo de baja frecuencia, por si se perdió un evento del tiempo
  // real fuera de la Bandeja (ella relee la suya al reconectar). Solo con la
  // página al frente: una pestaña olvidada no consulta nada.
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible" && !bandejaMontada()) void refetchUnread();
    }, RESPALDO_MS);
    return () => clearInterval(t);
  }, [refetchUnread]);

  // Avisos de mensaje nuevo (de upstream 045/056): sonido, contador en la
  // pestaña y aviso del sistema cuando el operador no está mirando Vocero.
  useDesbloquearAudio();
  useTituloNoLeidos(chats);

  useEvents({
    onMessageNew: async ({ conversationId, message }) => {
      const m = message as Parameters<typeof cuerpoAviso>[0] & { direction?: string };
      if (debeSonar({ direction: m.direction, conversationId })) reproducirAviso();
      // Se decide ANTES de releer la lista: cuenta si miraba cuando llegó.
      const avisar = debeAvisarSistema({
        direction: m.direction,
        campana: sonidoActivado(),
        permiso: permisoAvisos(),
        visible: document.visibilityState === "visible",
        foco: document.hasFocus(),
      });
      const lista = bandejaMontada()
        ? await esperarLista(8000, (l) => !avisar || l.some((c) => c.id === conversationId))
        : await refetchUnread();
      // Una conversación del Laboratorio no está en la lista: no avisa.
      const conv = avisar ? lista?.find((c) => c.id === conversationId) : undefined;
      if (conv) {
        void mostrarAvisoSistema({
          titulo: conv.contact.name,
          cuerpo: cuerpoAviso(m),
          tag: conversationId,
          url: urlDeConversacion(conversationId),
          alAbrir: (url) => abrirConversacionDeAviso(url, (u) => router.push(u)),
        });
      }
    },
    onConversationUpdated: () => {
      if (!bandejaMontada()) void refetchUnread();
    },
    // 077: tras un corte, lo que pasó mientras tanto cambia quién espera.
    onReconnect: () => {
      if (!bandejaMontada()) void refetchUnread();
    },
  });

  const version = commit ?? { commit: BUILD_COMMIT, verified: BUILD_COMMIT !== "" };
  const settingsActive = pathname.startsWith("/settings");
  // Citas va después de Pipeline: es el paso siguiente de un trato, no una
  // sección aparte.
  const conAgenda = agenda
    ? [...NAV.slice(0, 2), AGENDA_ITEM, ...NAV.slice(2)]
    : NAV;
  // 905 — Cotizador va justo después de Contactos: se cotiza a un cliente.
  const items = cotizador
    ? (() => {
        const i = conAgenda.findIndex((n) => n.href === "/contacts") + 1;
        return [...conAgenda.slice(0, i), COTIZADOR_ITEM, ...conAgenda.slice(i)];
      })()
    : conAgenda;

  return (
    <aside
      // Móvil: cajón que se desliza desde la izquierda (siempre montado, así
      // la transición corre en ambos sentidos). Escritorio: columna fija.
      // `visibility` va en la transición a propósito: al cerrar mantiene el
      // cajón visible mientras se desliza y recién entonces lo oculta, que es
      // lo que lo saca del orden de tabulación en móvil.
      className={cn(
        // `text-foreground` explícito: sin él, el texto sin color propio (el
        // nombre del usuario, el nombre white-label en BrandLogo) hereda el
        // color YA CALCULADO en <body> con el tema de la página, no el de
        // `.nav-dark` — y un texto oscuro sobre este fondo oscuro se pierde.
        "nav-dark fixed inset-y-0 left-0 z-50 flex w-[17rem] shrink-0 flex-col overflow-y-auto border-r bg-subtle px-3 pb-3.5 pt-4 text-foreground transition-[transform,visibility] duration-200",
        "lg:static lg:visible lg:z-auto lg:w-56 lg:translate-x-0 lg:overflow-visible lg:transition-none",
        open ? "visible translate-x-0 shadow-pop" : "invisible -translate-x-full"
      )}
    >
      {/* Marca: el logo de Vocero o, white-label, la inicial y el nombre */}
      <div className="mb-5 flex items-start gap-1.5 px-2 pt-0.5">
        {/* En móvil el cajón necesita su propio cierre: el velo no siempre es
            alcanzable con el pulgar. */}
        <button
          onClick={onClose}
          aria-label="Cerrar el menú"
          className="-ml-1 mt-0.5 rounded-md p-1.5 text-text-3 hover:bg-accent hover:text-foreground lg:hidden"
        >
          <X className="h-[18px] w-[18px]" strokeWidth={1.8} />
        </button>
        <div className="min-w-0">
          <BrandLogo branding={branding} />
          <span className="kicker mt-2 block">CRM · WhatsApp</span>
        </div>
      </div>

      <nav className="flex flex-col gap-0.5">
        {items.map((item) => {
          const active =
            pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link key={item.href} href={item.href} className={navItemClass(active)}>
              <item.icon
                className={cn("h-[17px] w-[17px]", active ? "text-brand" : "text-text-3")}
                strokeWidth={1.8}
              />
              <span className="flex-1">{item.label}</span>
              {item.badge && unread > 0 && (
                <span className="flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-brand px-1.5 text-[10.5px] font-bold text-brand-fg">
                  {unread}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      <div className="flex-1" />

      {/* 048 — Solo cuando el navegador ofrece instalar la app. */}
      <BotonInstalar className={navItemClass(false)} />

      <Link href="/settings" className={navItemClass(settingsActive)}>
        <Settings
          className={cn("h-[17px] w-[17px]", settingsActive ? "text-brand" : "text-text-3")}
          strokeWidth={1.8}
        />
        Ajustes
      </Link>

      <BotonActivarAvisos className={navItemClass(false)} />

      <div className="mt-1 flex items-center gap-2.5 rounded-sm px-2.5 py-2 hover:bg-accent">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-soft text-xs font-bold text-brand-text">
          {initials(userName)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold">{userName}</span>
          <span className="block truncate text-[11px] text-text-3">
            {role === "owner" ? "Propietario" : "Equipo"} · En línea
          </span>
        </span>
        <button
          aria-label={sonido ? "Silenciar avisos" : "Activar sonido de avisos"}
          title={sonido ? "Silenciar avisos de mensaje nuevo" : "Activar sonido de avisos"}
          aria-pressed={sonido}
          className="rounded p-1 text-text-3 hover:text-foreground"
          onClick={() => {
            const siguiente = !sonido;
            setSonido(siguiente);
            guardarSonido(siguiente);
            if (siguiente) reproducirAviso();
          }}
        >
          {sonido ? (
            <Volume2 className="h-4 w-4" strokeWidth={1.7} />
          ) : (
            <VolumeX className="h-4 w-4" strokeWidth={1.7} />
          )}
        </button>
        <ThemeToggle initial={theme} />
        <button
          aria-label="Cerrar sesión"
          title="Cerrar sesión"
          className="rounded p-1 text-text-3 hover:text-foreground"
          onClick={async () => {
            // 051 — Lo escrito no se queda en un equipo que ya no es suyo.
            limpiarBorradores();
            await signOut();
            router.push("/login");
            router.refresh();
          }}
        >
          <LogOut className="h-4 w-4" strokeWidth={1.7} />
        </button>
      </div>

      {/* Qué versión está corriendo. Discreta pero siempre visible: la duda
          "¿ya se desplegó?" aparece justo cuando algo no funciona, y mandar a
          alguien a comparar commits en el servidor significa que no lo hará. */}
      {/* `text-2` y no `text-3`: a 10.5px, el gris más claro no pasa AA contra
          el fondo de la barra. Discreta sí, ilegible no. */}
      {/* El nombre sale de la marca, no de una constante: esto es white-label,
          y una instancia rebautizada que dice "Vocero" en el tooltip delata el
          producto de debajo justo donde el operador la mira todos los días. */}
      {/* Un commit que no salió del build lo dice (#50): presentarlo igual
          que uno verificado es la insignia mintiendo justo cuando alguien la
          consulta para saber qué código corre. El aviso es el ícono (color de
          advertencia: basta 3:1 para un gráfico) y el texto va en `text-2`,
          que pasa AA sobre la barra en cualquier tema. */}
      <p
        className="mt-2 px-2.5 font-mono text-[10.5px] tracking-[0.06em] text-text-2"
        title={versionTitle(branding.name, version)}
      >
        {versionLabel(version.commit)}
        {version.commit && !version.verified && (
          <span className="mt-0.5 flex items-center gap-1">
            <AlertTriangle
              className="h-3 w-3 shrink-0 text-warning-text"
              strokeWidth={2}
              aria-hidden
            />
            {UNVERIFIED_COMMIT_NOTE}
          </span>
        )}
      </p>
    </aside>
  );
}
