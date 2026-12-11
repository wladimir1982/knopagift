// The admin CLI (ADR-0006, admins, rule 4): the only way to create an admin.
//   pnpm --filter api admin:create --email anna@example.com --name "Anna"
//   pnpm --filter api admin:enrol --email anna@example.com
// Both print a one-time enrolment link, valid 24 hours; a new link revokes the previous one.
import { parseArgs } from "node:util";
import {
  createAdmin,
  enrolmentLink,
  findAdminByEmail,
  issueEnrolmentToken,
} from "../admin-auth/enrolment";
import type { Database } from "../db/database.tokens";

export type AdminCommand =
  { command: "create"; email: string; displayName: string } | { command: "enrol"; email: string };

export const USAGE = [
  "Usage:",
  '  admin:create --email <e-mail> --name "<display name>"   create an admin and print an enrolment link',
  "  admin:enrol --email <e-mail>                           print a new enrolment link (revokes the old one)",
].join("\n");

export class UsageError extends Error {}

export function parseAdminCommand(argv: readonly string[]): AdminCommand {
  const [command, ...rest] = argv;
  let values: { email?: string; name?: string };
  try {
    ({ values } = parseArgs({
      args: [...rest],
      options: { email: { type: "string" }, name: { type: "string" } },
      strict: true,
      allowPositionals: false,
    }));
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
  if (!values.email) throw new UsageError("--email is required");
  if (command === "create") {
    if (!values.name) throw new UsageError("--name is required");
    return { command, email: values.email, displayName: values.name };
  }
  if (command === "enrol") {
    if (values.name !== undefined) throw new UsageError("--name is only for admin:create");
    return { command, email: values.email };
  }
  throw new UsageError(`Unknown command "${command ?? ""}"`);
}

export interface AdminCommandResult {
  adminId: string;
  link: string;
  expiresAt: Date;
}

export async function runAdminCommand(
  db: Database,
  command: AdminCommand,
  options: { adminOrigin: string; now: Date },
): Promise<AdminCommandResult> {
  const admin =
    command.command === "create"
      ? await createAdmin(db, { email: command.email, displayName: command.displayName })
      : await findAdminByEmail(db, command.email);
  if (!admin) throw new UsageError(`No admin with the e-mail ${command.email}`);
  const { token, expiresAt } = await issueEnrolmentToken(db, admin.id, options.now);
  return { adminId: admin.id, link: enrolmentLink(options.adminOrigin, token), expiresAt };
}
