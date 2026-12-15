export type UserRole = "farmer" | "buyer" | "admin";

export type BuyerType =
  | "restaurant"
  | "retailer"
  | "wholesaler"
  | "food_processor"
  | "other";

export interface Profile {
  id: string;
  email: string | null;
  full_name: string;
  organization_name: string | null;
  role: UserRole;
  role_locked?: boolean;
  buyer_type: BuyerType | null;
  phone: string | null;
  state: string;
  district: string;
  city_village: string;
  location: string;
  latitude: number | null;
  longitude: number | null;
  farm_location: string | null;
  main_crops: string[];
  typical_available_quantity: number | null;
  preferred_crops: string[];
  typical_order_quantity: number | null;
  preferred_unit: string | null;
  max_price_per_unit: number | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface IntegrationStatus {
  supabase_configured: boolean;
  gemini_configured: boolean;
}

export interface HealthResponse {
  status: string;
  service: string;
  version: string;
  environment: string;
  integrations: IntegrationStatus;
  timestamp: string;
}

export type ListingStatus =
  | "available"
  | "reserved"
  | "sold"
  | "expired"
  | "draft";

export interface Listing {
  id: string;
  farmer_id: string;
  crop_name: string;
  quantity: number;
  unit: string;
  price_per_unit: number;
  location: string;
  latitude: number | null;
  longitude: number | null;
  harvest_date: string;
  expiry_date: string;
  freshness_window_days: number;
  description: string;
  status: ListingStatus;
  created_at: string | null;
  updated_at: string | null;
}

export interface ListingCreatePayload {
  farmer_id: string;
  crop_name: string;
  quantity: number;
  unit: string;
  price_per_unit: number;
  location: string;
  latitude?: number | null;
  longitude?: number | null;
  harvest_date: string;
  expiry_date?: string | null;
  freshness_window_days?: number | null;
  description?: string;
  status?: ListingStatus;
}

export interface ListingUpdatePayload {
  expected_updated_at: string | null;
  crop_name?: string;
  quantity?: number;
  unit?: string;
  price_per_unit?: number;
  location?: string;
  latitude?: number | null;
  longitude?: number | null;
  harvest_date?: string;
  expiry_date?: string | null;
  freshness_window_days?: number | null;
  description?: string;
  status?: ListingStatus;
}

export interface ListingQueryParams {
  status?: ListingStatus;
  crop_name?: string;
  location?: string;
  farmer_id?: string;
  max_price?: number;
  min_quantity?: number;
  limit?: number;
  offset?: number;
}

export interface ListingListResponse {
  items: Listing[];
  count: number;
}

export interface DeleteListingResponse {
  deleted: boolean;
  id: string;
  message: string;
}

export type OrderStatus =
  | "pending"
  | "confirmed"
  | "rejected"
  | "ready_for_pickup"
  | "completed"
  | "cancelled";

export interface Order {
  listing_snapshot?: Pick<Listing, "crop_name" | "unit" | "location"> | null;
  id: string;
  listing_id: string;
  buyer_id: string;
  farmer_id: string;
  quantity: number;
  unit_price: number;
  total_price: number;
  status: OrderStatus;
  pickup_date: string | null;
  notes: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface OrderCreatePayload {
  listing_id: string;
  buyer_id: string;
  quantity: number;
  pickup_date?: string | null;
  notes?: string | null;
}

export interface OrderStatusUpdatePayload {
  status: OrderStatus;
  notes?: string | null;
}

export interface OrderQueryParams {
  buyer_id?: string;
  farmer_id?: string;
  listing_id?: string;
  status?: OrderStatus;
  limit?: number;
  offset?: number;
}

export interface OrderListResponse {
  items: Order[];
  count: number;
}

export interface BuyerPreferences {
  buyer_id?: string | null;
  buyer_name?: string | null;
  buyer_type?: BuyerType | null;
  location?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  preferred_crops?: string[];
  desired_quantity?: number | null;
  desired_unit?: string | null;
  max_price_per_unit?: number | null;
  min_freshness_days?: number | null;
}

export type MatchingMode = "listings_for_buyer" | "buyers_for_listing";

export interface MatchingRequest {
  mode?: MatchingMode | null;
  listing_id?: string | null;
  buyer_id?: string | null;
  buyer_preferences?: BuyerPreferences | null;
  crop_filter?: string | null;
  include_expired?: boolean;
  limit?: number;
}

export interface FactorBreakdown {
  score: number;
  weight: number;
  weighted_contribution: number;
  reason: string;
}

export interface ScoreBreakdown {
  location: FactorBreakdown;
  quantity: FactorBreakdown;
  freshness: FactorBreakdown;
  price: FactorBreakdown;
}

export interface MatchRecommendation {
  target_type: "listing" | "buyer";
  target_id: string;
  title: string;
  crop_name: string | null;
  location: string | null;
  price_per_unit: number | null;
  quantity: number | null;
  unit: string | null;
  buyer_type: BuyerType | null;
  crop_preference_match: boolean | null;
  total_score: number;
  breakdown: ScoreBreakdown;
  explanation: string;
}

export interface MatchingResponse {
  mode: MatchingMode;
  engine_type: string;
  weights: Record<string, number>;
  total_candidates_evaluated: number;
  recommendations: MatchRecommendation[];
}

export type DescriptionTone = "professional" | "urgent" | "friendly";

export interface GenerateDescriptionRequest {
  crop_name: string;
  quantity: number;
  unit: string;
  price_per_unit: number;
  location: string;
  harvest_date: string;
  expiry_date?: string | null;
  freshness_window_days?: number | null;
  quality_notes?: string | null;
  tone?: DescriptionTone;
}

export interface GenerateDescriptionResponse {
  description: string;
  used_ai: boolean;
  provider: string;
  model: string | null;
  note: string | null;
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface AIChatRequest {
  message: string;
  listing_id?: string | null;
  include_live_listings?: boolean;
  conversation_history?: ChatMessage[];
}

export interface AIChatResponse {
  reply: string;
  used_ai: boolean;
  provider: string;
  model: string | null;
  referenced_listing_ids: string[];
  note: string | null;
}

export interface ValidationErrorItem {
  loc?: Array<string | number>;
  msg?: string;
  type?: string;
}

export interface FastAPIErrorBody {
  error?: string;
  detail?: string | ValidationErrorItem[];
}

export type NotificationType =
  | "order_placed"
  | "order_received"
  | "order_confirmed"
  | "order_rejected"
  | "order_ready_for_pickup"
  | "order_completed"
  | "order_cancelled"
  | "listing_low_stock"
  | "listing_reserved"
  | "listing_expired"
  | "listing_match_available";

export interface NotificationItem {
  id: string;
  recipient_id: string;
  title: string;
  message: string;
  type: NotificationType;
  related_entity_type: string | null;
  related_entity_id: string | null;
  action_url: string | null;
  is_read: boolean;
  read_at: string | null;
  created_at: string | null;
}

export interface NotificationQueryParams {
  unread_only?: boolean;
  limit?: number;
  offset?: number;
}

export interface NotificationListResponse {
  items: NotificationItem[];
  count: number;
  unread_count: number;
}

export interface MarkAllReadResponse {
  updated_count: number;
}

export interface DeleteNotificationResponse {
  deleted: boolean;
  id: string;
}
