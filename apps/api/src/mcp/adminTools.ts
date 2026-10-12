// MCP admin tools — proxy + descriptions for the admin surface.
// These tools are exposed to the admin console (and, gated by entitlement,
// to the Partner session) so operators can inspect workspaces, users,
// KPI metrics, and audit logs without bespoke REST calls.
import { z } from 'zod';

// admin.workspaces.list — paginated list of all workspaces.
export const adminWorkspacesListSchema = z.object({
  limit: z.number().int().min(1).max(200).default(50),
  cursor: z.string().uuid().optional(),
  plan: z.enum(['free', 'pro', 'ai_pro_plus', 'team']).optional(),
});
export type AdminWorkspacesListInput = z.infer<typeof adminWorkspacesListSchema>;

// admin.users.search — search users by email / display name / phone.
export const adminUsersSearchSchema = z.object({
  q: z.string().min(1).max(200),
  limit: z.number().int().min(1).max(50).default(20),
});
export type AdminUsersSearchInput = z.infer<typeof adminUsersSearchSchema>;

// admin.metrics.kpi — global KPI snapshot (DAU, MAU, recipe runs, agent runs).
export const adminMetricsKpiSchema = z.object({
  window: z.enum(['day', 'week', 'month']).default('day'),
});
export type AdminMetricsKpiInput = z.infer<typeof adminMetricsKpiSchema>;

// admin.audit.export — generate (and email back) an audit log export for a
// date range. Heavy operation, off the request path.
export const adminAuditExportSchema = z.object({
  fromDate: z.string().date(),
  toDate: z.string().date(),
  format: z.enum(['json', 'csv']).default('json'),
  emailTo: z.string().email().optional(),
});
export type AdminAuditExportInput = z.infer<typeof adminAuditExportSchema>;

export const ADMIN_TOOL_DEFS = [
  {
    name: 'admin.workspaces.list',
    description:
      'Paginated list of all workspaces. Optionally filter by plan tier. Returns { workspaces, nextCursor }.',
    parameters: adminWorkspacesListSchema,
  },
  {
    name: 'admin.users.search',
    description:
      'Search users by email, display name, or phone (partial match). Returns up to N profile rows with lastSeenAt.',
    parameters: adminUsersSearchSchema,
  },
  {
    name: 'admin.metrics.kpi',
    description:
      'Return a KPI snapshot for the requested window: DAU, MAU, recipe runs, agent runs, partner sessions, error rate.',
    parameters: adminMetricsKpiSchema,
  },
  {
    name: 'admin.audit.export',
    description:
      'Queue an audit log export for a date range. Returns a job id; the host emails a download URL when ready.',
    parameters: adminAuditExportSchema,
  },
] as const;

export const ADMIN_TOOL_DOCS = {
  'admin.workspaces.list': 'Paginated list of all workspaces, filterable by plan tier.',
  'admin.users.search': 'Search users by email / display name / phone.',
  'admin.metrics.kpi': 'KPI snapshot (DAU/MAU/recipe runs/agent runs/partner sessions).',
  'admin.audit.export': 'Queue an audit log export; emails a download URL when ready.',
} as const;
