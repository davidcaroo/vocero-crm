import { isVoceroName } from "@/lib/brand";
import { DEFAULT_BRANDING } from "@/lib/branding";
import { getBranding } from "@/server/branding";
import { BrandLogo, BrandTile } from "@/components/brand-mark";

/**
 * Pantalla de entrada. En escritorio, dos columnas: a la izquierda un panel
 * con el acento de la marca (logo, nombre, frase y datos del negocio); a la
 * derecha el formulario sobre la escenografía del hero (rejilla y
 * resplandores). En el celular, solo el formulario con la marca encima.
 *
 * La frase y los datos son de cada instancia y no se editan desde la app:
 * `LOGIN_FRASE` y `LOGIN_DATOS` (separados por «|»). Sin ellos, la descripción
 * neutra de siempre; con la marca Vocero, el titular de la landing.
 */
function textosDeEntrada() {
  const frase = process.env.LOGIN_FRASE?.trim() || null;
  const datos = (process.env.LOGIN_DATOS ?? "")
    .split("|")
    .map((d) => d.trim())
    .filter(Boolean)
    .slice(0, 4);
  return { frase, datos };
}

export default async function AuthLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const branding = await getBranding().catch(() => DEFAULT_BRANDING);
  const vocero = isVoceroName(branding.name);
  const { frase, datos } = textosDeEntrada();
  const descripcion = frase ?? "CRM de WhatsApp con agente de IA";

  return (
    <main className="grid min-h-screen bg-subtle lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      {/* Panel de marca: solo en escritorio */}
      <section
        className="brand-tile relative hidden overflow-hidden text-brand-fg lg:flex lg:flex-col lg:justify-between lg:p-12 xl:p-16"
        aria-label={branding.name}
      >
        <div className="login-panel-trama absolute inset-0" aria-hidden />
        <div className="relative flex items-center gap-3">
          <BrandTile
            branding={branding}
            className="h-12 w-12 rounded-[14px] text-[24px] ring-2 ring-white/40"
          />
          <span className="text-[24px] font-[750] leading-none tracking-tight">
            {branding.name}
          </span>
        </div>

        <div className="relative flex max-w-[30rem] flex-col gap-8">
          <h2 className="text-balance text-[34px] font-[750] leading-[1.12] tracking-[-0.025em] xl:text-[40px]">
            {descripcion}
          </h2>
          {datos.length > 0 && (
            <ul className="flex flex-col gap-3">
              {datos.map((d) => (
                <li key={d} className="flex items-center gap-3 text-[15px] font-medium">
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full bg-current opacity-80"
                    aria-hidden
                  />
                  {d}
                </li>
              ))}
            </ul>
          )}
        </div>

        <p className="relative text-[13px] opacity-90">
          Acceso exclusivo para el equipo de {branding.name}.
        </p>
      </section>

      {/* Formulario */}
      <section className="relative flex items-center justify-center overflow-hidden p-4 py-10">
        <div className="brand-grid absolute inset-0" aria-hidden />
        <div className="brand-glow brand-glow-a" aria-hidden />
        <div className="brand-glow brand-glow-b" aria-hidden />

        <div className="relative w-full max-w-sm lg:max-w-[26rem]">
          <div className="mb-8 flex flex-col items-center gap-4 text-center lg:hidden">
            <BrandLogo branding={branding} size="lg" />
            {vocero ? (
              <h1 className="text-[24px] font-bold leading-tight tracking-[-0.03em]">
                El CRM{" "}
                <span
                  className="bg-clip-text font-serif text-[1.18em] font-normal italic tracking-[-0.01em] text-transparent"
                  style={{
                    backgroundImage:
                      "linear-gradient(92deg, var(--accent) 12%, #00b4f0 88%)",
                  }}
                >
                  que es tuyo.
                </span>
              </h1>
            ) : (
              <div>
                <h1 className="sr-only">{branding.name}</h1>
                <p className="text-sm text-text-3">{descripcion}</p>
              </div>
            )}
          </div>
          {children}
        </div>
      </section>
    </main>
  );
}
