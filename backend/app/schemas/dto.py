from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field


class LoginRequest(BaseModel):
    email: str
    password: str
    tenant_id: UUID | None = None


class RegisterRequest(BaseModel):
    email: str
    password: str = Field(min_length=6)
    display_name: str = Field(min_length=1, max_length=80)
    tenant_name: str = Field(min_length=2, max_length=160)


class SwitchTenantRequest(BaseModel):
    tenant_id: UUID


class TenantMembershipOut(BaseModel):
    tenant_id: UUID
    tenant_name: str
    slug: str
    plan_tier: str
    role: str
    profile_completed: bool = False
    usable_seal_count: int = 0
    quota_config: dict


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user_id: UUID
    email: str
    display_name: str
    active_tenant: TenantMembershipOut
    memberships: list[TenantMembershipOut]


class SealOut(BaseModel):
    id: UUID
    tenant_id: UUID
    name: str
    entity_name: str
    seal_type: str
    width_mm: float
    height_mm: float
    status: str
    usage_count: int
    preview_url: str
    can_use: bool = True
    authorized_member_count: int = 0
    created_at: datetime


class SealStatusPatch(BaseModel):
    status: Literal["active", "frozen", "revoked"]


class SealPermissionEntryIn(BaseModel):
    member_id: UUID
    expires_at: datetime | None = None


class SealPermissionsPutRequest(BaseModel):
    grants: list[SealPermissionEntryIn] = Field(default_factory=list)


class SealPermissionOut(BaseModel):
    id: UUID
    seal_id: UUID
    member_id: UUID
    user_id: UUID
    display_name: str
    email: str
    member_role: str
    member_status: str
    granted_by_name: str | None = None
    expires_at: datetime | None = None
    is_expired: bool = False
    created_at: datetime


class BankAccountItem(BaseModel):
    id: str = Field(default="", max_length=64)
    label: str = Field(default="", max_length=40)
    account_name: str = Field(min_length=1, max_length=200)
    bank_name: str = Field(min_length=1, max_length=200)
    account_no: str = Field(min_length=4, max_length=48)
    branch_code: str = Field(default="", max_length=32)
    remark: str = Field(default="", max_length=200)
    is_default: bool = False


class EnterpriseLicenseOut(BaseModel):
    id: str
    label: str
    original_filename: str
    mime_type: str
    file_size: int
    preview_url: str
    download_url: str
    uploaded_at: str


class EnterpriseProfileOut(BaseModel):
    tenant_id: UUID
    name: str
    slug: str
    plan_tier: str
    credit_code: str = ""
    legal_representative: str = ""
    contact_phone: str = ""
    address: str = ""
    bank_accounts: list[BankAccountItem] = Field(default_factory=list)
    license_files: list[EnterpriseLicenseOut] = Field(default_factory=list)
    profile_completed: bool = False
    quota_config: dict
    member_count: int = 0
    active_member_count: int = 0
    seal_count: int = 0
    active_seal_count: int = 0
    created_at: datetime


class EnterpriseUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=160)
    credit_code: str | None = Field(default=None, max_length=64)
    legal_representative: str | None = Field(default=None, max_length=100)
    contact_phone: str | None = Field(default=None, max_length=32)
    address: str | None = Field(default=None, max_length=300)
    bank_accounts: list[BankAccountItem] | None = None


class CreateWorkspaceRequest(BaseModel):
    tenant_name: str = Field(min_length=2, max_length=160)
    credit_code: str = Field(default="", max_length=64)
    legal_representative: str = Field(default="", max_length=100)
    contact_phone: str = Field(default="", max_length=32)
    address: str = Field(default="", max_length=300)


class MemberSealGrantOut(BaseModel):
    seal_id: UUID
    seal_name: str
    seal_type: str
    seal_status: str
    expires_at: datetime | None = None
    is_expired: bool = False
    created_at: datetime


class MemberOtherTenantOut(BaseModel):
    tenant_id: UUID
    tenant_name: str
    role: str
    status: str
    usable_seal_count: int = 0


class EnterpriseMemberOut(BaseModel):
    member_id: UUID
    user_id: UUID
    email: str
    display_name: str
    phone: str | None = None
    role: str
    status: str
    is_seal_manager: bool = False
    authorized_seals: list[MemberSealGrantOut] = Field(default_factory=list)
    other_managed_tenants: list[MemberOtherTenantOut] = Field(default_factory=list)
    created_at: datetime


class AddMemberRequest(BaseModel):
    email: str = Field(min_length=3, max_length=160)
    role: Literal["owner", "seal_admin", "operator", "viewer"] = "operator"
    display_name: str | None = Field(default=None, max_length=80)
    phone: str | None = Field(default=None, max_length=32)
    password: str | None = Field(default=None, max_length=100)
    seal_ids: list[UUID] = Field(default_factory=list)


class AddMemberResponse(BaseModel):
    member: EnterpriseMemberOut
    created_new_user: bool


class UpdateMemberRequest(BaseModel):
    role: Literal["owner", "seal_admin", "operator", "viewer"] | None = None
    status: Literal["active", "disabled"] | None = None


class MemberSealGrantIn(BaseModel):
    seal_id: UUID
    expires_at: datetime | None = None


class MemberSealPermissionsPutRequest(BaseModel):
    grants: list[MemberSealGrantIn] = Field(default_factory=list)


class CrossTenantCandidateOut(BaseModel):
    user_id: UUID
    email: str
    display_name: str
    phone: str | None = None
    other_tenants: list[str] = Field(default_factory=list)


class CrossTenantSealBriefOut(BaseModel):
    id: UUID
    name: str
    entity_name: str
    seal_type: str
    status: str


class CrossTenantEnterpriseAccessOut(BaseModel):
    tenant_id: UUID
    tenant_name: str
    is_current_tenant: bool = False
    operator_role: str
    can_manage_membership: bool = False
    is_member: bool = False
    member_id: UUID | None = None
    role: str | None = None
    status: str | None = None
    seals: list[CrossTenantSealBriefOut] = Field(default_factory=list)
    grants: list[MemberSealGrantOut] = Field(default_factory=list)


class CrossTenantMemberAccessOut(BaseModel):
    user_id: UUID
    email: str
    display_name: str
    is_self: bool = False
    tenants: list[CrossTenantEnterpriseAccessOut] = Field(default_factory=list)


class CrossTenantAccessItemIn(BaseModel):
    tenant_id: UUID
    enabled: bool
    role: Literal["owner", "seal_admin", "operator", "viewer"] = "operator"
    status: Literal["active", "disabled"] = "active"
    grants: list[MemberSealGrantIn] = Field(default_factory=list)


class CrossTenantAccessPutRequest(BaseModel):
    items: list[CrossTenantAccessItemIn] = Field(default_factory=list)


class ContractFileOut(BaseModel):
    id: UUID
    stage: str
    original_filename: str
    mime_type: str
    file_size: int
    page_count: int
    page_dimensions: list[dict]
    sha256: str
    download_url: str
    created_at: datetime


class ContractOut(BaseModel):
    id: UUID
    tenant_id: UUID
    contract_no: str
    title: str
    party_a: str
    party_b: str
    amount: str
    status: str
    error_message: str | None = None
    source_file_id: UUID | None = None
    converted_file_id: UUID | None = None
    stamped_file_id: UUID | None = None
    page_count: int = 0
    files: list[ContractFileOut] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class ContractStatusCounts(BaseModel):
    all: int = 0
    ready: int = 0
    stamped: int = 0


class ContractPageOut(BaseModel):
    items: list[ContractOut] = Field(default_factory=list)
    total: int = 0
    page: int = 1
    page_size: int = 10
    total_pages: int = 0
    counts: ContractStatusCounts = Field(default_factory=ContractStatusCounts)


class SuggestPositionRequest(BaseModel):
    seal_id: UUID


class SuggestPositionResponse(BaseModel):
    matched: bool
    page: int
    cx_ratio: float
    cy_ratio: float
    angle_deg: float
    matched_text: str
    reason: str
    elapsed_ms: float


class PlacedStampIn(BaseModel):
    seal_id: UUID
    page: int = Field(ge=1)
    cx_ratio: float = Field(ge=0.0, le=1.0)
    cy_ratio: float = Field(ge=0.0, le=1.0)
    angle_deg: float = Field(default=0.0, ge=-180.0, le=180.0)


class SeamSealConfigIn(BaseModel):
    enabled: bool = False
    seal_id: UUID | None = None
    side: Literal["right", "left"] = "right"
    y_ratio: float = Field(default=0.5, ge=0.05, le=0.95)
    bleed_mm: float = Field(default=0.5, ge=0.0, le=3.0)
    skip_first_page: bool = False
    group_size: int = Field(default=12, ge=2, le=20)


class StampContractRequest(BaseModel):
    stamps: list[PlacedStampIn] = Field(default_factory=list)
    seam: SeamSealConfigIn = Field(default_factory=SeamSealConfigIn)
    output_mode: Literal["vector_overlay", "flattened_image"] = "flattened_image"
    dpi: int = Field(default=220, ge=150, le=300)


class StampContractResponse(BaseModel):
    contract_id: UUID
    output_file: ContractFileOut
    audit_log_id: UUID
    output_mode: str
    summary: str
    output_sha256: str


class AuditLogOut(BaseModel):
    id: UUID
    contract_id: UUID
    output_file_id: UUID
    operator_name: str
    contract_title: str
    summary: str
    stamp_payload: dict
    output_mode: str
    output_sha256: str
    client_ip: str
    download_url: str
    created_at: datetime


class AuditLogModeCounts(BaseModel):
    all: int = 0
    flattened_image: int = 0
    vector_overlay: int = 0


class AuditLogPageOut(BaseModel):
    items: list[AuditLogOut] = Field(default_factory=list)
    total: int = 0
    page: int = 1
    page_size: int = 10
    total_pages: int = 0
    counts: AuditLogModeCounts = Field(default_factory=AuditLogModeCounts)
