/** Firms, roles and the signed-in user. Permissions come from the API (lib/access.ts there). */

export type Role = "admin" | "lawyer" | "staff" | "accounts";
export type Action =
  | "matters.view"
  | "matters"
  | "matters.delete"
  | "documents"
  | "chat"
  | "clients"
  | "billing"
  | "billing.time"
  | "billing.settings"
  | "team";

export interface Me {
  id: string;
  email: string;
  name: string | null;
  timezone: string;
  emailReminders: boolean;
  morningBrief: boolean;
  firm: { id: string; name: string } | null;
  role: Role | null;
  permissions: Action[];
  firms: { id: string; name: string; role: Role }[];
  /** Gmail address invitations are sent from, when connected. */
  gmailSender: string | null;
  /** Google is configured on the server (so Gmail can be connected). */
  googleAvailable: boolean;
}

export interface Member {
  id: string;
  name: string | null;
  email: string;
  role: Role;
  joinedAt: string;
  you: boolean;
}

export interface Invitation {
  id: string;
  email: string;
  role: Role;
  expiresAt: string;
  createdAt: string;
  expired: boolean;
  inviteUrl?: string;
  /** The Gmail address it was sent from; null when the default email service sent it. */
  sentFrom?: string | null;
}

export interface TeamInfo {
  firm: { id: string; name: string };
  role: Role;
  members: Member[];
  invitations: Invitation[];
}

export interface PersonRef {
  id: string;
  name: string | null;
  email: string;
}

export const ROLES: Role[] = ["admin", "lawyer", "staff", "accounts"];
export const ROLE_LABEL: Record<Role, string> = { admin: "Admin", lawyer: "Lawyer", staff: "Staff", accounts: "Accounts" };
export const ROLE_HINT: Record<Role, string> = {
  admin: "Everything, including team and billing settings",
  lawyer: "Matters, documents, chat and billing",
  staff: "Matters, documents, diary and their own time; no billing",
  accounts: "Billing and clients; matter details without documents or chat",
};

export const personName = (p: Pick<PersonRef, "name" | "email">) => p.name || p.email;
export const initials = (p: Pick<PersonRef, "name" | "email">) =>
  personName(p)
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
