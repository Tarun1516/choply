/**
 * The name a cook types to confirm deleting their account: the display name,
 * or the start of the email address when there is none. The app shows it and
 * the API compares against it, so both must derive it the same way.
 */
export function accountName(displayName: string | null | undefined, email: string | null | undefined): string {
  return displayName?.trim() || email?.split('@')[0]?.trim() || '';
}
