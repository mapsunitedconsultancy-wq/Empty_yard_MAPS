// Typed read-model interfaces matching live Postgres tables and views.

export interface YardLayoutRow {
  id: string;
  name: string;
  version: number;
  status: 'draft' | 'active' | 'retired';
  plot_w_m: number | null;
  plot_l_m: number | null;
  default_max_tiers: number;
  source_json: Record<string, unknown>;
  activated_at: string | null;
}

export interface YardBlockRow {
  id: string;
  layout_id: string;
  code: string;
  name: string;
  size_ft: number;
  size_type_group: string | null;
  purpose: string;
  lie: 'NS' | 'EW';
  aisle_side: 'N' | 'S' | 'E' | 'W';
  served_from: string;
  both_ends: boolean;
  bays_count: number;
  rows_count: number;
  max_tiers: number;
  x0: number | null;
  y0: number | null;
  x1: number | null;
  y1: number | null;
  use_note: string;
}

export interface YardFeatureRow {
  id: string;
  layout_id: string;
  kind: string;
  name: string;
  geom: Record<string, unknown>;
  props: Record<string, unknown>;
}

export interface YardAreaRow {
  id: string;
  layout_id: string | null;
  code: string;
  name: string;
  kind: string;
  size_ft: number | null;
  x0: number | null;
  y0: number | null;
  x1: number | null;
  y1: number | null;
  active: boolean;
}

export interface SlotTierBox {
  tier: number;
  visit_id: string;
  container_no: string;
  status: string;
  grade: string | null;
  line: string | null;
  photo_status: string | null;
}

export interface SlotReservationEntry {
  tier: number;
  visit_id: string;
  expires_at: string;
}

export interface SlotStackRow {
  slot_id: string;
  depot_id: string;
  layout_id: string;
  code: string;
  block_code: string;
  size_ft: number;
  block_purpose: string;
  bay_no: number;
  row_no: number;
  max_tiers: number;
  x: number | null;
  y: number | null;
  w: number | null;
  l: number | null;
  blocked_reason: string | null;
  height: number;
  tiers: SlotTierBox[];
  top_container: string | null;
  reserved_tiers: SlotReservationEntry[];
  free_to_pick: boolean;
}

export interface DailyStockRow {
  depot_id: string;
  visit_id: string;
  container_no: string;
  iso_code: string | null;
  size_ft: number | null;
  type_group: string | null;
  teu: number | null;
  owner_party_id: string | null;
  owner_name: string | null;
  block_code: string | null;
  slot_code: string | null;
  tier: number | null;
  status: string;
  grade: string | null;
  cleanliness: string | null;
  photo_status: string;
  in_at: string;
  in_date_ist: string;
  dwell_days_ist: number;
}

export interface LocatorSearchRow {
  entity_kind: 'container' | 'release_order' | 'survey';
  depot_id: string;
  entity_id: string;
  primary_key: string;
  secondary_label: string;
  status_label: string;
}

export interface GateQueueRow {
  visit_id: string;
  depot_id: string;
  container_no: string;
  iso_code: string | null;
  line_name: string | null;
  status: string;
  in_truck: string | null;
  in_driver: string | null;
  in_at: string;
  wait_minutes: number | null;
}

export interface PendingPhotoRow {
  visit_id: string;
  depot_id: string;
  container_no: string;
  iso_code: string | null;
  line_name: string | null;
  photo_status: string;
  photos_due_at: string | null;
  is_overdue: boolean;
  slot_code: string | null;
  tier: number | null;
  photo_count: number;
}
