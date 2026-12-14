export type TenantRole = 'owner' | 'seal_admin' | 'operator' | 'viewer';

export interface TenantMembership {
  tenant_id: string;
  tenant_name: string;
  slug: string;
  plan_tier: string;
  role: TenantRole | string;
  profile_completed: boolean;
  usable_seal_count?: number;
  quota_config: {
    monthly_stamps?: number;
    used_stamps?: number;
  };
}

export interface AuthSession {
  access_token: string;
  token_type: string;
  user_id: string;
  email: string;
  display_name: string;
  active_tenant: TenantMembership;
  memberships: TenantMembership[];
}

export interface SealItem {
  id: string;
  tenant_id: string;
  name: string;
  entity_name: string;
  seal_type: string;
  width_mm: number;
  height_mm: number;
  status: 'active' | 'frozen' | 'revoked';
  usage_count: number;
  preview_url: string;
  can_use: boolean;
  authorized_member_count: number;
  created_at: string;
}

export interface SealPermissionItem {
  id: string;
  seal_id: string;
  member_id: string;
  user_id: string;
  display_name: string;
  email: string;
  member_role: string;
  member_status: string;
  granted_by_name?: string | null;
  expires_at?: string | null;
  is_expired: boolean;
  created_at: string;
}

export interface BankAccountItem {
  id: string;
  label: string;
  account_name: string;
  bank_name: string;
  account_no: string;
  branch_code: string;
  remark: string;
  is_default: boolean;
}

export interface EnterpriseLicenseItem {
  id: string;
  label: string;
  original_filename: string;
  mime_type: string;
  file_size: number;
  preview_url: string;
  download_url: string;
  uploaded_at: string;
}

export interface EnterpriseProfile {
  tenant_id: string;
  name: string;
  slug: string;
  plan_tier: string;
  credit_code: string;
  legal_representative: string;
  contact_phone: string;
  address: string;
  bank_accounts: BankAccountItem[];
  license_files: EnterpriseLicenseItem[];
  profile_completed: boolean;
  quota_config: {
    monthly_stamps?: number;
    used_stamps?: number;
  };
  member_count: number;
  active_member_count: number;
  seal_count: number;
  active_seal_count: number;
  created_at: string;
}

export interface MemberSealGrant {
  seal_id: string;
  seal_name: string;
  seal_type: string;
  seal_status: string;
  expires_at?: string | null;
  is_expired: boolean;
  created_at: string;
}

export interface MemberOtherTenant {
  tenant_id: string;
  tenant_name: string;
  role: TenantRole | string;
  status: 'active' | 'disabled' | string;
  usable_seal_count: number;
}

export interface EnterpriseMember {
  member_id: string;
  user_id: string;
  email: string;
  display_name: string;
  phone?: string | null;
  role: TenantRole | string;
  status: 'active' | 'disabled' | string;
  is_seal_manager: boolean;
  authorized_seals: MemberSealGrant[];
  other_managed_tenants?: MemberOtherTenant[];
  created_at: string;
}

export interface CrossTenantCandidate {
  user_id: string;
  email: string;
  display_name: string;
  phone?: string | null;
  other_tenants: string[];
}

export interface CrossTenantSealBrief {
  id: string;
  name: string;
  entity_name: string;
  seal_type: string;
  status: 'active' | 'frozen' | 'revoked' | string;
}

export interface CrossTenantEnterpriseAccess {
  tenant_id: string;
  tenant_name: string;
  is_current_tenant: boolean;
  operator_role: TenantRole | string;
  can_manage_membership: boolean;
  is_member: boolean;
  member_id?: string | null;
  role?: TenantRole | string | null;
  status?: 'active' | 'disabled' | string | null;
  seals: CrossTenantSealBrief[];
  grants: MemberSealGrant[];
}

export interface CrossTenantMemberAccess {
  user_id: string;
  email: string;
  display_name: string;
  is_self: boolean;
  tenants: CrossTenantEnterpriseAccess[];
}

export interface CrossTenantAccessItemIn {
  tenant_id: string;
  enabled: boolean;
  role: TenantRole;
  status: 'active' | 'disabled';
  grants: { seal_id: string; expires_at?: string | null }[];
}

export interface AddMemberResp {
  member: EnterpriseMember;
  created_new_user: boolean;
}

export interface PageDimension {
  page: number;
  width_pt: number;
  height_pt: number;
  rotation: number;
}

export interface ContractFileItem {
  id: string;
  stage: 'source' | 'converted_pdf' | 'stamped_pdf';
  original_filename: string;
  mime_type: string;
  file_size: number;
  page_count: number;
  page_dimensions: PageDimension[];
  sha256: string;
  download_url: string;
  created_at: string;
}

export interface ContractItem {
  id: string;
  tenant_id: string;
  contract_no: string;
  title: string;
  party_a: string;
  party_b: string;
  amount: string;
  status: 'converting' | 'ready' | 'stamped' | 'failed' | 'void';
  error_message?: string | null;
  source_file_id?: string | null;
  converted_file_id?: string | null;
  stamped_file_id?: string | null;
  page_count: number;
  files: ContractFileItem[];
  created_at: string;
  updated_at: string;
}

export interface ContractStatusCounts {
  all: number;
  ready: number;
  stamped: number;
}

export interface ContractPageResp {
  items: ContractItem[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
  counts: ContractStatusCounts;
}

export interface PlacedStamp {
  localId: string;
  seal_id: string;
  page: number;
  cx_ratio: number;
  cy_ratio: number;
  angle_deg: number;
}

export interface SeamConfig {
  enabled: boolean;
  seal_id: string;
  side: 'right' | 'left';
  y_ratio: number;
  bleed_mm: number;
  skip_first_page: boolean;
  group_size: number;
}

export interface SuggestPositionResp {
  matched: boolean;
  page: number;
  cx_ratio: number;
  cy_ratio: number;
  angle_deg: number;
  matched_text: string;
  reason: string;
  elapsed_ms: number;
}

export interface StampResultResp {
  contract_id: string;
  output_file: ContractFileItem;
  audit_log_id: string;
  output_mode: string;
  summary: string;
  output_sha256: string;
}

export interface AuditLogItem {
  id: string;
  contract_id: string;
  output_file_id: string;
  operator_name: string;
  contract_title: string;
  summary: string;
  stamp_payload: Record<string, unknown>;
  output_mode: string;
  output_sha256: string;
  client_ip: string;
  download_url: string;
  created_at: string;
}

export interface AuditLogModeCounts {
  all: number;
  flattened_image: number;
  vector_overlay: number;
}

export interface AuditLogPageResp {
  items: AuditLogItem[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
  counts: AuditLogModeCounts;
}
