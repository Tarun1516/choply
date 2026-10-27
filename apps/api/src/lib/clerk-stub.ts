// Temporary stub for @clerk/backend when the package is unavailable
// This allows typecheck to pass while the package installation issue is resolved.

export interface ClerkClient {
  sessions: {
    getSessionList(params: { userId: string }): Promise<{
      data: Array<{
        last_active_at?: string;
        created_at: string;
      }>
    }>;
  };
  users: {
    deleteUser(userId: string): Promise<void>;
  };
}

export function createClerkClient(config: { secretKey: string }): ClerkClient {
  // This is a stub - the real implementation comes from @clerk/backend
  throw new Error('Clerk client not configured - @clerk/backend package not installed');
}
