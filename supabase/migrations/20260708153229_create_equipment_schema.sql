-- MPaCT LIMS equipment schema (empty tables only)


create table public.staff (
  staff_id bigint generated always as identity primary key,
  name text not null,
  email text,
  contact_phone text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.vendors (
  vendor_id bigint generated always as identity primary key,
  name text not null,
  support_phone text,
  support_email text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.consumables (
  consumable_id bigint generated always as identity primary key,
  name text not null,
  description text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.equipment (
  equipment_id bigint generated always as identity primary key,

  -- Equipment Identification & Description
  equipment_photo text,
  asset_tag text,
  equipment_name text not null,
  equipment_type text,
  manufacturer text,
  model text,
  serial_number text,
  equipment_description text,
  status text,
  equipment_status_verified boolean,

  -- Location & Ownership
  current_physical_location text,
  department_college_owner text,
  current_owner_id bigint references public.staff (staff_id) on delete set null,
  custodian_id bigint references public.staff (staff_id) on delete set null,
  date_of_last_inventory_check date,

  -- Physical & Environmental Requirements
  required_utilities_power text,
  physical_dimensions text,
  specialized_tables_benches text,
  equipment_weight text,
  power_type jsonb,
  ups_requirement boolean,
  cleanroom_classification_required boolean,
  humidity text,
  temperature_range text,
  vibration_table_needs text,
  noise_level text,
  samples_required boolean,

  -- Training & Personnel Contacts
  date_of_training_scheduled date,
  technician_id bigint references public.staff (staff_id) on delete set null,
  additional_requirements text,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.equipment_financial (
  financial_id bigint generated always as identity primary key,
  equipment_id bigint not null unique references public.equipment (equipment_id) on delete cascade,
  purchase_order text,
  date_po_placed date,
  actual_delivery_date date,
  equipment_price numeric(12, 2),
  total_capitalized_cost numeric(12, 2),
  funding_source_type text,
  primary_vendor_id bigint references public.vendors (vendor_id) on delete set null,
  warranty_expiration_date date,
  quotation text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.equipment_maintenance (
  maintenance_id bigint generated always as identity primary key,
  equipment_id bigint not null unique references public.equipment (equipment_id) on delete cascade,
  pm_schedule_frequency text,
  next_pm_due_date date,
  last_calibration_date date,
  next_calibration_due_date date,
  additional_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.equipment_service_logs (
  service_log_id bigint generated always as identity primary key,
  equipment_id bigint not null references public.equipment (equipment_id) on delete cascade,
  work_order_id text,
  date_service_performed date,
  type_of_service text,
  vendor_id bigint references public.vendors (vendor_id) on delete set null,
  downtime_period text,
  cost_of_service numeric(12, 2),
  parts_used_replaced text,
  notes_brief_resolution text,
  link_to_full_service_report text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.equipment_compliance (
  compliance_id bigint generated always as identity primary key,
  equipment_id bigint not null unique references public.equipment (equipment_id) on delete cascade,
  required_regulatory_body text,
  safety_inspection_date date,
  next_inspection_due_date date,
  license_expiration_date date,
  required_operator_training boolean,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Reference columns: Safety Data Sheet, Manual, Spec Sheet, Installation Docs
create table public.equipment_documents (
  document_id bigint generated always as identity primary key,
  equipment_id bigint not null references public.equipment (equipment_id) on delete cascade,
  document_type text not null check (
    document_type in (
      'safety_data_sheet',
      'manual',
      'spec_sheet',
      'installation_docs'
    )
  ),
  document_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (equipment_id, document_type)
);

create table public.equipment_consumables (
  equipment_consumable_id bigint generated always as identity primary key,
  equipment_id bigint not null references public.equipment (equipment_id) on delete cascade,
  consumable_id bigint not null references public.consumables (consumable_id) on delete cascade,
  notes text,
  created_at timestamptz not null default now(),
  unique (equipment_id, consumable_id)
);

create index equipment_current_owner_id_idx on public.equipment (current_owner_id);
create index equipment_custodian_id_idx on public.equipment (custodian_id);
create index equipment_technician_id_idx on public.equipment (technician_id);
create index equipment_financial_primary_vendor_id_idx on public.equipment_financial (primary_vendor_id);
create index equipment_service_logs_equipment_id_idx on public.equipment_service_logs (equipment_id);
create index equipment_service_logs_vendor_id_idx on public.equipment_service_logs (vendor_id);
create index equipment_documents_equipment_id_idx on public.equipment_documents (equipment_id);
create index equipment_consumables_equipment_id_idx on public.equipment_consumables (equipment_id);
create index equipment_consumables_consumable_id_idx on public.equipment_consumables (consumable_id);

alter table public.staff enable row level security;
alter table public.vendors enable row level security;
alter table public.consumables enable row level security;
alter table public.equipment enable row level security;
alter table public.equipment_financial enable row level security;
alter table public.equipment_maintenance enable row level security;
alter table public.equipment_service_logs enable row level security;
alter table public.equipment_compliance enable row level security;
alter table public.equipment_documents enable row level security;
alter table public.equipment_consumables enable row level security;
