import type {
  AddMemberResp,
  AuditLogItem,
  AuditLogPageResp,
  AuthSession,
  BankAccountItem,
  ContractItem,
  ContractPageResp,
  CrossTenantAccessItemIn,
  CrossTenantCandidate,
  CrossTenantMemberAccess,
  EnterpriseLicenseItem,
  EnterpriseMember,
  EnterpriseProfile,
  PlacedStamp,
  SealItem,
  SealPermissionItem,
  SeamConfig,
  StampResultResp,
  SuggestPositionResp,
  TenantRole,
} from '../types/api';

const TOKEN_KEY = 'hetong_saas_jwt';

export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');

export function resolveApiUrl(path: string): string {
  if (!path) return path;
  if (/^https?:\/\//i.test(path)) return path;
  if (!API_BASE_URL) return path;
  return `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;
}

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function apiFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(init.headers || {});
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const resp = await fetch(resolveApiUrl(url), { ...init, headers });
  if (!resp.ok) {
    let detail = `请求失败 (${resp.status})`;
    try {
      const err = await resp.json();
      if (err?.detail) detail = typeof err.detail === 'string' ? err.detail : JSON.stringify(err.detail);
    } catch {
      // ignore
    }
    throw new Error(detail);
  }
  if (resp.status === 204) return undefined as T;
  return resp.json() as Promise<T>;
}

export const api = {
  login(email: string, password: string): Promise<AuthSession> {
    return apiFetch('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  },

  register(email: string, password: string, display_name: string, tenant_name: string): Promise<AuthSession> {
    return apiFetch('/api/v1/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, password, display_name, tenant_name }),
    });
  },

  me(): Promise<AuthSession> {
    return apiFetch('/api/v1/auth/me');
  },

  switchTenant(tenant_id: string): Promise<AuthSession> {
    return apiFetch('/api/v1/auth/switch-tenant', {
      method: 'POST',
      body: JSON.stringify({ tenant_id }),
    });
  },

  listSeals(status?: string): Promise<SealItem[]> {
    const qs = status ? `?status=${encodeURIComponent(status)}` : '';
    return apiFetch(`/api/v1/seals${qs}`);
  },

  async fetchDemoPaperPhotoBlob(): Promise<Blob> {
    const token = getStoredToken();
    const resp = await fetch(resolveApiUrl('/api/v1/seals/demo-paper-photo'), {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!resp.ok) throw new Error('获取模拟红章照片失败');
    return resp.blob();
  },

  extractSealPreview(
    file: Blob,
    threshold: number,
    gain: number,
    colorMode: string,
    enhance = 0.65
  ): Promise<{ image_base64: string; byte_size: number }> {
    const fd = new FormData();
    fd.append('file', file, 'seal.jpg');
    fd.append('threshold', String(threshold));
    fd.append('gain', String(gain));
    fd.append('color_mode', colorMode);
    fd.append('enhance', String(enhance));
    fd.append('force_extract', 'true');
    return apiFetch('/api/v1/seals/extract-preview', { method: 'POST', body: fd });
  },

  createSeal(params: {
    file: Blob;
    filename: string;
    name: string;
    entity_name: string;
    seal_type: string;
    width_mm: number;
    height_mm: number;
    threshold: number;
    gain: number;
    color_mode: string;
    enhance?: number;
    force_extract: boolean;
  }): Promise<SealItem> {
    const fd = new FormData();
    fd.append('file', params.file, params.filename);
    fd.append('name', params.name);
    fd.append('entity_name', params.entity_name);
    fd.append('seal_type', params.seal_type);
    fd.append('width_mm', String(params.width_mm));
    fd.append('height_mm', String(params.height_mm));
    fd.append('threshold', String(params.threshold));
    fd.append('gain', String(params.gain));
    fd.append('color_mode', params.color_mode);
    fd.append('enhance', String(params.enhance ?? 0.65));
    fd.append('force_extract', String(params.force_extract));
    return apiFetch('/api/v1/seals', { method: 'POST', body: fd });
  },

  updateSealStatus(sealId: string, status: 'active' | 'frozen' | 'revoked'): Promise<SealItem> {
    return apiFetch(`/api/v1/seals/${sealId}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  },

  sealImageUrl(sealId: string, clean = false): string {
    const token = getStoredToken() || '';
    return resolveApiUrl(
      `/api/v1/seals/${sealId}/preview?clean=${clean ? 'true' : 'false'}&token=${encodeURIComponent(token)}`
    );
  },

  listContracts(q?: string, status?: string): Promise<ContractItem[]> {
    const sp = new URLSearchParams();
    if (q) sp.set('q', q);
    if (status && status !== 'all') sp.set('status', status);
    const qs = sp.toString();
    return apiFetch(`/api/v1/contracts${qs ? `?${qs}` : ''}`);
  },

  listContractsPage(params: {
    q?: string;
    status?: string;
    page?: number;
    page_size?: number;
    signal?: AbortSignal;
  }): Promise<ContractPageResp> {
    const sp = new URLSearchParams();
    if (params.q && params.q.trim()) sp.set('q', params.q.trim());
    if (params.status && params.status !== 'all') sp.set('status', params.status);
    if (params.page) sp.set('page', String(params.page));
    if (params.page_size) sp.set('page_size', String(params.page_size));
    const qs = sp.toString();
    return apiFetch(`/api/v1/contracts/page${qs ? `?${qs}` : ''}`, { signal: params.signal });
  },

  uploadContract(params: {
    file: File;
    title?: string;
    contract_no?: string;
    party_a?: string;
    party_b?: string;
    amount?: string;
  }): Promise<ContractItem> {
    const fd = new FormData();
    fd.append('file', params.file);
    if (params.title) fd.append('title', params.title);
    if (params.contract_no) fd.append('contract_no', params.contract_no);
    if (params.party_a) fd.append('party_a', params.party_a);
    if (params.party_b) fd.append('party_b', params.party_b);
    if (params.amount) fd.append('amount', params.amount);
    fd.append('sync_convert', 'true');
    return apiFetch('/api/v1/contracts/upload', { method: 'POST', body: fd });
  },

  deleteContract(contractId: string): Promise<void> {
    return apiFetch(`/api/v1/contracts/${contractId}`, { method: 'DELETE' });
  },

  suggestPosition(contractId: string, sealId: string): Promise<SuggestPositionResp> {
    return apiFetch(`/api/v1/contracts/${contractId}/suggest-position`, {
      method: 'POST',
      body: JSON.stringify({ seal_id: sealId }),
    });
  },

  stampContract(
    contractId: string,
    stamps: PlacedStamp[],
    seam: SeamConfig,
    outputMode: 'flattened_image' | 'vector_overlay'
  ): Promise<StampResultResp> {
    return apiFetch(`/api/v1/contracts/${contractId}/stamp`, {
      method: 'POST',
      body: JSON.stringify({
        stamps: stamps.map(s => ({
          seal_id: s.seal_id,
          page: s.page,
          cx_ratio: s.cx_ratio,
          cy_ratio: s.cy_ratio,
          angle_deg: s.angle_deg,
        })),
        seam: {
          enabled: seam.enabled,
          seal_id: seam.enabled ? seam.seal_id : null,
          side: seam.side,
          y_ratio: seam.y_ratio,
          bleed_mm: seam.bleed_mm,
          skip_first_page: seam.skip_first_page,
          group_size: seam.group_size,
        },
        output_mode: outputMode,
        dpi: 220,
      }),
    });
  },

  listAuditLogs(): Promise<AuditLogItem[]> {
    return apiFetch('/api/v1/audit-logs');
  },

  listAuditLogsPage(params: {
    q?: string;
    output_mode?: string;
    page?: number;
    page_size?: number;
    signal?: AbortSignal;
  }): Promise<AuditLogPageResp> {
    const sp = new URLSearchParams();
    if (params.q && params.q.trim()) sp.set('q', params.q.trim());
    if (params.output_mode && params.output_mode !== 'all') sp.set('output_mode', params.output_mode);
    if (params.page) sp.set('page', String(params.page));
    if (params.page_size) sp.set('page_size', String(params.page_size));
    const qs = sp.toString();
    return apiFetch(`/api/v1/audit-logs/page${qs ? `?${qs}` : ''}`, { signal: params.signal });
  },

  getEnterpriseProfile(): Promise<EnterpriseProfile> {
    return apiFetch('/api/v1/enterprise');
  },

  updateEnterpriseProfile(payload: {
    name?: string;
    credit_code?: string;
    legal_representative?: string;
    contact_phone?: string;
    address?: string;
    bank_accounts?: BankAccountItem[];
  }): Promise<EnterpriseProfile> {
    return apiFetch('/api/v1/enterprise', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  uploadEnterpriseLicense(file: File, label: string): Promise<EnterpriseLicenseItem> {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('label', label.trim() || '营业执照');
    return apiFetch('/api/v1/enterprise/licenses', { method: 'POST', body: fd });
  },

  deleteEnterpriseLicense(licenseId: string): Promise<void> {
    return apiFetch(`/api/v1/enterprise/licenses/${licenseId}`, { method: 'DELETE' });
  },

  enterpriseLicenseUrl(licenseId: string, download = false): string {
    const token = getStoredToken() || '';
    const sp = new URLSearchParams();
    if (download) sp.set('download', 'true');
    if (token) sp.set('token', token);
    return resolveApiUrl(`/api/v1/enterprise/licenses/${licenseId}?${sp.toString()}`);
  },

  createWorkspace(payload: {
    tenant_name: string;
    credit_code?: string;
    legal_representative?: string;
    contact_phone?: string;
    address?: string;
  }): Promise<AuthSession> {
    return apiFetch('/api/v1/enterprise/workspaces', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  listEnterpriseMembers(): Promise<EnterpriseMember[]> {
    return apiFetch('/api/v1/enterprise/members');
  },

  listCrossTenantCandidates(): Promise<CrossTenantCandidate[]> {
    return apiFetch('/api/v1/enterprise/cross-tenant-candidates');
  },

  getMemberCrossTenantAccess(memberId: string): Promise<CrossTenantMemberAccess> {
    return apiFetch(`/api/v1/enterprise/members/${memberId}/cross-tenant-access`);
  },

  putMemberCrossTenantAccess(
    memberId: string,
    items: CrossTenantAccessItemIn[]
  ): Promise<CrossTenantMemberAccess> {
    return apiFetch(`/api/v1/enterprise/members/${memberId}/cross-tenant-access`, {
      method: 'PUT',
      body: JSON.stringify({ items }),
    });
  },

  addEnterpriseMember(payload: {
    email: string;
    role: TenantRole;
    display_name?: string;
    phone?: string;
    password?: string;
    seal_ids?: string[];
  }): Promise<AddMemberResp> {
    return apiFetch('/api/v1/enterprise/members', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateEnterpriseMember(
    memberId: string,
    payload: { role?: TenantRole; status?: 'active' | 'disabled' }
  ): Promise<EnterpriseMember> {
    return apiFetch(`/api/v1/enterprise/members/${memberId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  removeEnterpriseMember(memberId: string): Promise<void> {
    return apiFetch(`/api/v1/enterprise/members/${memberId}`, { method: 'DELETE' });
  },

  putMemberSealPermissions(
    memberId: string,
    grants: { seal_id: string; expires_at?: string | null }[]
  ): Promise<EnterpriseMember> {
    return apiFetch(`/api/v1/enterprise/members/${memberId}/seal-permissions`, {
      method: 'PUT',
      body: JSON.stringify({ grants }),
    });
  },

  listSealPermissions(sealId: string): Promise<SealPermissionItem[]> {
    return apiFetch(`/api/v1/seals/${sealId}/permissions`);
  },

  putSealPermissions(
    sealId: string,
    grants: { member_id: string; expires_at?: string | null }[]
  ): Promise<SealPermissionItem[]> {
    return apiFetch(`/api/v1/seals/${sealId}/permissions`, {
      method: 'PUT',
      body: JSON.stringify({ grants }),
    });
  },
};
