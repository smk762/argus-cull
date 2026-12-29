import { refuseWithoutPassword } from "@/lib/pagePassword";

/** Runs before every request the live server takes. There is deliberately no `config.matcher`: a path left out of one
would be served without the password. The static demo has no server, so its build does not read this file. */
export function proxy(request: Request): Response | undefined {
  return refuseWithoutPassword(request.headers, process.env) ?? undefined;
}
