// Staff roles and what each may do. One place for every permission rule: the API endpoints
// check these (authoritative) and the staff pages use the same functions to hide controls.
//
//   owner  the business owner: everything.
//   admin  runs the machine day to day: products, settings, machine, and staff-role accounts.
//   staff  stock, fill, motor tests; views the rest.

export const ROLES = ['owner', 'admin', 'staff'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABEL: Record<Role, string> = { owner: 'Owner', admin: 'Admin', staff: 'Staff' };

export function isRole(v: unknown): v is Role {
	return typeof v === 'string' && (ROLES as readonly string[]).includes(v);
}

/** Products, prices, photos, copy-to-slots. */
export const canEditCatalog = (role: Role): boolean => role === 'owner' || role === 'admin';

/** Save settings (all groups). */
export const canEditSettings = (role: Role): boolean => role === 'owner' || role === 'admin';

/** Clear the credit held in the controller (Machine page). */
export const canClearCredit = (role: Role): boolean => role === 'owner' || role === 'admin';

/** Who a rule allows, as owner-facing text: "Owner or admin", "Owner only". */
export function whoMay(rule: (role: Role) => boolean): string {
	const names = ROLES.filter(rule).map((r, i) => (i === 0 ? ROLE_LABEL[r] : ROLE_LABEL[r].toLowerCase()));
	if (names.length === 0) return 'Nobody';
	if (names.length === 1) return `${names[0]} only`;
	return `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`;
}

/** See the Staff accounts page and audit log. */
export const canViewAccounts = (role: Role): boolean => role === 'owner' || role === 'admin';

/** Roles this actor may give a new account. */
export function assignableRoles(role: Role): Role[] {
	if (role === 'owner') return [...ROLES];
	if (role === 'admin') return ['staff'];
	return [];
}

export type StaffAction = 'add' | 'disable' | 'enable' | 'reset_pin';

/**
 * May `actor` do `action` to the account `target`? (For 'add', target is the new account's role.)
 * The owner may do anything (the last-owner guard is enforced in staff-core). An admin manages
 * staff-role accounts only, plus resetting its own PIN.
 */
export function canManageStaff(
	actor: { staffId: number | null; role: Role },
	target: { id?: number | null; role: Role },
	action: StaffAction
): boolean {
	if (actor.role === 'owner') return true;
	if (actor.role !== 'admin') return false;
	if (action === 'reset_pin' && target.id != null && target.id === actor.staffId) return true;
	return target.role === 'staff';
}
