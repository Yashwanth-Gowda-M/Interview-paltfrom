export type NavSectionId =
  | 'dashboard'
  | 'organizations'
  | 'users'
  | 'candidates'
  | 'jobs'
  | 'question-bank'
  | 'question-collections'
  | 'interview-templates'
  | 'interviews'
  | 'live-room'
  | 'assessments'
  | 'selection-criteria'
  | 'scorecards'
  | 'hiring-decisions'
  | 'reports'
  | 'analytics'
  | 'notifications'
  | 'audit-logs'
  | 'settings';

export interface AuthUser {
  userId: string;
  email: string;
  fullName: string;
  sessionId: string;
  organizationId: string;
  organizationName: string;
  roleCode: string;
  permissions: string[];
  isSuperAdmin: boolean;
  mfaEnabled: boolean;
  memberships: Array<{
    organizationId: string;
    organizationName: string;
    organizationSlug: string;
    roleCode: string;
    roleName: string;
    departmentName?: string;
  }>;
}

export interface ToastItem {
  id: string;
  type: 'success' | 'error' | 'info';
  title: string;
  message?: string;
}
