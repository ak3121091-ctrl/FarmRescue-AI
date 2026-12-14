import { apiRequest } from "@/lib/api/client";
import type {
  AIChatRequest,
  AIChatResponse,
  DeleteListingResponse,
  DeleteNotificationResponse,
  GenerateDescriptionRequest,
  GenerateDescriptionResponse,
  HealthResponse,
  Listing,
  ListingCreatePayload,
  ListingListResponse,
  ListingQueryParams,
  ListingUpdatePayload,
  MarkAllReadResponse,
  MatchingRequest,
  MatchingResponse,
  NotificationItem,
  NotificationListResponse,
  NotificationQueryParams,
  Order,
  OrderCreatePayload,
  OrderListResponse,
  OrderQueryParams,
  OrderStatusUpdatePayload,
} from "@/types/api";

export const healthApi = {
  check: (signal?: AbortSignal) =>
    apiRequest<HealthResponse>("/api/health", {
      method: "GET",
      auth: "none",
      signal,
    }),
};

export const listingsApi = {
  list: (params?: ListingQueryParams, signal?: AbortSignal) =>
    apiRequest<ListingListResponse>("/api/listings", {
      method: "GET",
      params: params as Record<string, string | number | undefined>,
      auth: params?.status && params.status !== "available" ? "required" : "optional",
      signal,
    }),

  get: (listingId: string, signal?: AbortSignal) =>
    apiRequest<Listing>(`/api/listings/${listingId}`, {
      method: "GET",
      auth: "optional",
      signal,
    }),

  create: (payload: ListingCreatePayload) =>
    apiRequest<Listing, ListingCreatePayload>("/api/listings", {
      method: "POST",
      body: payload,
      auth: "required",
    }),

  update: (listingId: string, payload: ListingUpdatePayload) =>
    apiRequest<Listing, ListingUpdatePayload>(`/api/listings/${listingId}`, {
      method: "PUT",
      body: payload,
      auth: "required",
    }),

  remove: (listingId: string) =>
    apiRequest<DeleteListingResponse>(`/api/listings/${listingId}`, {
      method: "DELETE",
      auth: "required",
    }),
};

export const matchingApi = {
  recommend: (payload: MatchingRequest) =>
    apiRequest<MatchingResponse, MatchingRequest>("/api/matching/recommend", {
      method: "POST",
      body: payload,
      auth:
        payload.listing_id || payload.buyer_id ? "required" : "optional",
    }),
};

export const ordersApi = {
  create: (payload: OrderCreatePayload) =>
    apiRequest<Order, OrderCreatePayload>("/api/orders", {
      method: "POST",
      body: payload,
      auth: "required",
    }),

  list: (params?: OrderQueryParams, signal?: AbortSignal) =>
    apiRequest<OrderListResponse>("/api/orders", {
      method: "GET",
      params: params as Record<string, string | number | undefined>,
      auth: "required",
      signal,
    }),

  get: (orderId: string, signal?: AbortSignal) =>
    apiRequest<Order>(`/api/orders/${orderId}`, {
      method: "GET",
      auth: "required",
      signal,
    }),

  updateStatus: (orderId: string, payload: OrderStatusUpdatePayload) =>
    apiRequest<Order, OrderStatusUpdatePayload>(`/api/orders/${orderId}/status`, {
      method: "PATCH",
      body: payload,
      auth: "required",
    }),
};

export const aiApi = {
  generateDescription: (payload: GenerateDescriptionRequest) =>
    apiRequest<GenerateDescriptionResponse, GenerateDescriptionRequest>(
      "/api/ai/generate-description",
      {
        method: "POST",
        body: payload,
        auth: "none",
      },
    ),

  chat: (payload: AIChatRequest) =>
    apiRequest<AIChatResponse, AIChatRequest>("/api/ai/chat", {
      method: "POST",
      body: payload,
      auth: "optional",
    }),
};

export const notificationsApi = {
  list: (params?: NotificationQueryParams, signal?: AbortSignal) =>
    apiRequest<NotificationListResponse>("/api/notifications", {
      method: "GET",
      params: params as Record<string, string | number | boolean | undefined>,
      auth: "required",
      signal,
    }),

  markRead: (notificationId: string) =>
    apiRequest<NotificationItem>(`/api/notifications/${notificationId}/read`, {
      method: "PATCH",
      auth: "required",
    }),

  markAllRead: () =>
    apiRequest<MarkAllReadResponse>("/api/notifications/read-all", {
      method: "PATCH",
      auth: "required",
    }),

  remove: (notificationId: string) =>
    apiRequest<DeleteNotificationResponse>(
      `/api/notifications/${notificationId}`,
      {
        method: "DELETE",
        auth: "required",
      },
    ),
};
