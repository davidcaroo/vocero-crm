import type { MetadataRoute } from "next";
import { DEFAULT_BRANDING } from "@/lib/branding";
import { buildManifest } from "@/lib/pwa";
import { getBranding } from "@/server/branding";

export const dynamic = "force-dynamic";

/**
 * 048 — El manifest de la app instalable, con la marca de la organización
 * (`/manifest.webmanifest`). Público: el navegador lo pide sin sesión.
 * Adaptado: este fork no tiene `productName`; usa el mismo texto que el título.
 */
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const branding = await getBranding().catch(() => DEFAULT_BRANDING);
  return buildManifest(branding, `CRM de WhatsApp de ${branding.name}`);
}
