import { isPublicSignupAllowed } from "@/server/auth/registration";
import { LoginForm } from "./login-form";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  // Si la base no contesta, se esconde el enlace: mejor sin él que llevar a
  // un registro cerrado.
  const puedeRegistrar = await isPublicSignupAllowed().catch(() => false);
  return <LoginForm puedeRegistrar={puedeRegistrar} />;
}
