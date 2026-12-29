// What a person types to set an account up, checked: the app's ID and its directory (tenant). The page checks before it
// sends and the server when it is sent, by the same rules. No Node or page API here.

/** A GUID, as Microsoft Entra shows its ids. */
const GUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** A domain name with at least one dot, in ASCII (`xn--` for others). */
const DOMAIN = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]*[a-z][a-z0-9-]*$/;
/** Microsoft's words for "whoever signs in": anyone, work and school accounts, personal ones. */
const ANY_TENANT: ReadonlySet<string> = new Set(["common", "organizations", "consumers"]);

/** The tenant of an account that names none. */
export const TENANT_DEFAULT = "common";

/** `text` as an application (client) ID; `undefined`: it is none. */
export function parseClientId(text: string): string | undefined {
	const clientId = text.trim().toLowerCase();
	return GUID.test(clientId) ? clientId : undefined;
}

/** `text` as a tenant, which becomes part of an address at Microsoft: `""` is "common"; `undefined`: it is none. */
export function parseTenant(text: string): string | undefined {
	const tenant = text.trim().toLowerCase();
	if (tenant === "") return TENANT_DEFAULT;
	return ANY_TENANT.has(tenant) || GUID.test(tenant) || DOMAIN.test(tenant) ? tenant : undefined;
}
