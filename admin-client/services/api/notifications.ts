import { apiFetch } from "~/services/http";

export interface PropertyNotification {
  id: string;
  notification_type: string;
  category: string;
  priority: "low" | "normal" | "high" | "urgent";
  title: string;
  message: string;
  action_url: string | null;
  action_label: string | null;
  is_read: boolean;
  created_at: string;
}

export interface NotificationPage {
  data: PropertyNotification[];
  meta: { page: number; limit: number; total: number };
}

export function listNotifications(page = 1, limit = 20): Promise<NotificationPage> {
  return apiFetch<NotificationPage>(`/notifications?page=${page}&limit=${limit}`);
}

export async function fetchUnreadCount(): Promise<number> {
  const response = await apiFetch<{ data: { unreadCount: number } }>(
    "/notifications/unread-count"
  );
  return response.data.unreadCount;
}

export function markNotificationRead(notificationId: string): Promise<unknown> {
  return apiFetch(`/notifications/${notificationId}/read`, { method: "PATCH" });
}

export function markAllNotificationsRead(): Promise<unknown> {
  return apiFetch("/notifications/read-all", { method: "PATCH" });
}

export interface EmailPreferences {
  transactionalEmail: boolean;
  optionalEmails: boolean;
  marketingEmail: boolean;
}

export async function fetchEmailPreferences(): Promise<EmailPreferences> {
  const response = await apiFetch<{ data: EmailPreferences }>("/notifications/preferences");
  return response.data;
}

export async function updateEmailPreferences(
  preferences: Partial<EmailPreferences>
): Promise<EmailPreferences> {
  const response = await apiFetch<{ data: EmailPreferences }>("/notifications/preferences", {
    method: "PATCH",
    body: preferences,
  });
  return response.data;
}
