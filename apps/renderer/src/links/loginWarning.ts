/** ticket 294: the Browser panel warns once per site about a page that looks like a sign-in; a site the user already chose to see here is not warned about. */
const warned = new Set<string>();
export const markLoginWarned = (site: string): void => { warned.add(site); };
export const shouldWarnLogin = (site: string): boolean => !warned.has(site);
export const clearLoginWarnings = (): void => warned.clear();
